using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;

/// <summary>
/// Защита сервера на уровне HTTP — всё, что подключается в Program.cs:
///   • лимиты Kestrel: размер запроса и заголовков (большой запрос не съест память);
///   • реальный IP клиента за обратным прокси (nginx и т. п.) — только от доверенного прокси;
///   • ограничение частоты запросов (rate limiting) по IP: общее на API и строже — на вход,
///     письма, загрузку, скачивание и тяжёлые запросы;
///   • CORS: чужие сайты не могут обращаться к API из браузера;
///   • заголовки безопасности и Content-Security-Policy для страницы;
///   • ответ на непойманную ошибку без подробностей (стек и SQL не уходят наружу).
/// Настройки — секция Security в appsettings.json (см. README).
/// </summary>
public static partial class Security
{
    /// <summary>Имена политик ограничения частоты (атрибут [EnableRateLimiting]).</summary>
    public static class Limits
    {
        /// <summary>Вход и проверка кодов: перебор паролей и кодов.</summary>
        public const string Auth = "auth";

        /// <summary>Всё, что отправляет письмо: регистрация, «Забыли пароль?», повторный код.</summary>
        public const string Mail = "mail";

        /// <summary>Билеты и прослушивания плеера.</summary>
        public const string Listen = "listen";

        public const string Upload = "upload";

        public const string Download = "download";

        /// <summary>Запросы, которые заметно нагружают сервер (рекомендации).</summary>
        public const string Heavy = "heavy";

        /// <summary>Создание новых записей пользователем (плейлисты).</summary>
        public const string Create = "create";
    }

    private const string TooManyRequests = "Слишком много запросов. Подождите немного и попробуйте снова";

    // ===== Kestrel =====

    /// <summary>
    /// Общий предел тела запроса — 1 МБ (весь JSON сайта на порядки меньше); загрузка аватара
    /// поднимает его для себя атрибутом [RequestSizeLimit]. Заголовок Server не раскрывает, на чём сайт.
    /// </summary>
    public static WebApplicationBuilder AddEchoServerLimits(this WebApplicationBuilder builder)
    {
        builder.WebHost.ConfigureKestrel(kestrel =>
        {
            kestrel.AddServerHeader = false;
            kestrel.Limits.MaxRequestBodySize = 1024 * 1024;
            kestrel.Limits.MaxRequestHeadersTotalSize = 32 * 1024;
            kestrel.Limits.MaxRequestLineSize = 8 * 1024;
        });
        builder.Services.Configure<FormOptions>(form =>
        {
            form.MultipartBodyLengthLimit = LocalFiles.MaxImageBytes + 1024 * 1024;
            form.ValueCountLimit = 64;
        });
        return builder;
    }

    // ===== Реальный IP за прокси =====

    /// <summary>
    /// X-Forwarded-For / X-Forwarded-Proto принимаются только от доверенных прокси: по умолчанию —
    /// от этой же машины (nginx на том же сервере), остальные — Security:Proxies. Иначе любой
    /// клиент подставил бы себе чужой IP и обошёл все лимиты.
    /// </summary>
    public static IServiceCollection AddEchoForwardedHeaders(this IServiceCollection services, IConfiguration config)
    {
        services.Configure<ForwardedHeadersOptions>(options =>
        {
            options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
            options.ForwardLimit = 1;
            foreach (var proxy in config.GetSection("Security:Proxies").Get<string[]>() ?? [])
                if (IPAddress.TryParse(proxy, out var address))
                    options.KnownProxies.Add(address);
        });
        return services;
    }

    /// <summary>
    /// Ключ клиента для лимитов: IPv4 целиком, IPv6 — по подсети /64 (у одного абонента их
    /// миллиарды, и по отдельному адресу лимит обходился бы сменой адреса).
    /// </summary>
    public static string ClientIp(HttpContext context)
    {
        var ip = context.Connection.RemoteIpAddress;
        if (ip == null) return "unknown";
        if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
        if (ip.AddressFamily != AddressFamily.InterNetworkV6) return ip.ToString();

        var bytes = ip.GetAddressBytes();
        Array.Clear(bytes, 8, 8);
        return new IPAddress(bytes) + "/64";
    }

    // ===== Ограничение частоты запросов =====

    /// <summary>
    /// Пределы подобраны с запасом для живого человека (страница при загрузке делает ~15 запросов,
    /// плеер — пару в минуту) и с учётом того, что за одним IP бывает целая квартира или офис.
    /// Превышение — ответ 429 с текстом и заголовком Retry-After.
    /// </summary>
    public static IServiceCollection AddEchoRateLimits(this IServiceCollection services)
    {
        services.AddRateLimiter(options =>
        {
            options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            options.OnRejected = async (context, ct) =>
            {
                if (context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retry))
                    context.HttpContext.Response.Headers.RetryAfter =
                        ((int)Math.Ceiling(retry.TotalSeconds)).ToString(CultureInfo.InvariantCulture);
                await context.HttpContext.Response.WriteAsJsonAsync(new { message = TooManyRequests }, ct);
            };

            // Общий предел на всё API с одного адреса; статика (страница, скрипт, картинки) — без него
            options.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(context =>
                context.Request.Path.StartsWithSegments("/api")
                    ? RateLimitPartition.GetSlidingWindowLimiter(ClientIp(context), _ => Window(300, TimeSpan.FromMinutes(1)))
                    : RateLimitPartition.GetNoLimiter("static"));

            AddPerIp(options, Limits.Auth, 30, TimeSpan.FromMinutes(5));
            AddPerIp(options, Limits.Mail, 6, TimeSpan.FromMinutes(10));
            AddPerIp(options, Limits.Listen, 120, TimeSpan.FromMinutes(1));
            AddPerIp(options, Limits.Upload, 10, TimeSpan.FromMinutes(10));
            AddPerIp(options, Limits.Download, 30, TimeSpan.FromMinutes(10));
            AddPerIp(options, Limits.Heavy, 30, TimeSpan.FromMinutes(1));
            AddPerIp(options, Limits.Create, 30, TimeSpan.FromHours(1));
        });
        return services;
    }

    private static void AddPerIp(RateLimiterOptions options, string policy, int permits, TimeSpan window) =>
        options.AddPolicy(policy, context => RateLimitPartition.GetSlidingWindowLimiter(ClientIp(context), _ => Window(permits, window)));

    private static SlidingWindowRateLimiterOptions Window(int permits, TimeSpan window) => new()
    {
        PermitLimit = permits,
        Window = window,
        SegmentsPerWindow = 6,
        QueueLimit = 0,
        AutoReplenishment = true
    };

    // ===== CORS =====

    /// <summary>
    /// Обращаться к API из браузера можно только со своего сайта и из Security:CorsOrigins.
    /// В режиме разработки дополнительно разрешены localhost и 127.0.0.1 на любом порту (Live Server).
    /// </summary>
    public static IServiceCollection AddEchoCors(this IServiceCollection services, IConfiguration config, IHostEnvironment env)
    {
        var allowed = (config.GetSection("Security:CorsOrigins").Get<string[]>() ?? [])
            .Select(origin => origin.Trim().TrimEnd('/'))
            .Where(origin => origin.Length > 0)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        var development = env.IsDevelopment();

        services.AddCors(options => options.AddDefaultPolicy(policy => policy
            .SetIsOriginAllowed(origin => allowed.Contains(origin) || (development && IsLocalOrigin(origin)))
            .AllowAnyMethod()
            .AllowAnyHeader()));
        return services;
    }

    private static bool IsLocalOrigin(string origin) =>
        Uri.TryCreate(origin, UriKind.Absolute, out var uri) && (uri.IsLoopback || uri.Host == "localhost");

    // ===== Ошибки =====

    /// <summary>
    /// Непойманная ошибка: в лог — подробности, клиенту — общий текст в привычном формате { message }.
    /// В режиме разработки остаётся стандартная страница с подробностями.
    /// </summary>
    public static WebApplication UseEchoErrors(this WebApplication app)
    {
        if (app.Environment.IsDevelopment()) return app;

        app.UseExceptionHandler(errors => errors.Run(async context =>
        {
            context.Response.StatusCode = StatusCodes.Status500InternalServerError;
            await context.Response.WriteAsJsonAsync(new { message = "Внутренняя ошибка сервера. Попробуйте позже" });
        }));
        return app;
    }

    /// <summary>
    /// Ошибки самого запроса — тело больше предела, оборванная загрузка: Kestrel бросает
    /// BadHttpRequestException, и без этого клиент получил бы 500, а лог — трассировку стека,
    /// которой любой мог бы его засорять. Здесь это обычный ответ с кодом из исключения (413, 400).
    /// Подключается сразу после UseEchoErrors.
    /// </summary>
    public static WebApplication UseEchoBadRequests(this WebApplication app)
    {
        app.Use(async (context, next) =>
        {
            try
            {
                await next();
            }
            catch (BadHttpRequestException e) when (!context.Response.HasStarted)
            {
                context.Response.Clear();
                context.Response.StatusCode = e.StatusCode;
                await context.Response.WriteAsJsonAsync(new
                {
                    message = e.StatusCode == StatusCodes.Status413PayloadTooLarge ? "Слишком большой запрос" : "Некорректный запрос"
                });
            }
        });
        return app;
    }

    // ===== Заголовки безопасности =====

    /// <summary>
    /// Заголовки на каждый ответ:
    ///   nosniff — браузер не «угадывает» тип файла (загруженная картинка не исполнится как скрипт);
    ///   X-Frame-Options / frame-ancestors — сайт нельзя встроить в чужую страницу (кликджекинг);
    ///   Referrer-Policy — другим сайтам не уходит полный адрес страницы;
    ///   Content-Security-Policy — страница выполняет только свои скрипты (см. ContentSecurityPolicy).
    /// CSP не отправляется в режиме разработки: dotnet watch встраивает в страницу свой скрипт.
    /// Ответы API не кешируются — в них личные данные.
    /// </summary>
    public static WebApplication UseEchoSecurityHeaders(this WebApplication app)
    {
        var csp = app.Environment.IsDevelopment() ? null : new ContentSecurityPolicy(app.Environment);

        app.Use(async (context, next) =>
        {
            var headers = context.Response.Headers;
            headers.XContentTypeOptions = "nosniff";
            headers.XFrameOptions = "DENY";
            headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
            headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=(), usb=()";
            headers["Cross-Origin-Opener-Policy"] = "same-origin";
            if (csp != null) headers.ContentSecurityPolicy = csp.Value;
            if (context.Request.Path.StartsWithSegments("/api")) headers.CacheControl = "no-store";
            await next();
        });
        return app;
    }

    /// <summary>
    /// Content-Security-Policy страницы. Встроенные скрипты index.html разрешены по их SHA-256:
    /// хеши считаются из самого файла и пересчитываются, когда файл меняется, — правка index.html
    /// не требует правки сервера. Любой другой встроенный или внедрённый скрипт браузер не выполнит,
    /// даже если злоумышленник найдёт способ вставить его в страницу.
    /// Медиа — только со своего сервера и из Media:Hosts (см. CloudUrl).
    /// </summary>
    private sealed partial class ContentSecurityPolicy(IWebHostEnvironment env)
    {
        private readonly string _indexPath = Path.Combine(env.ContentRootPath, "index.html");
        private readonly Lock _lock = new();
        private DateTime _stamp;
        private string _value = "";

        public string Value
        {
            get
            {
                var stamp = File.Exists(_indexPath) ? File.GetLastWriteTimeUtc(_indexPath) : DateTime.MinValue;
                lock (_lock)
                {
                    if (_value.Length == 0 || stamp != _stamp)
                    {
                        _value = Build(InlineScriptHashes());
                        _stamp = stamp;
                    }
                    return _value;
                }
            }
        }

        private static string Build(IEnumerable<string> scriptHashes)
        {
            var media = string.Join(" ", CloudUrl.Hosts.Select(host => "https://" + host));
            return string.Join("; ",
                "default-src 'self'",
                "script-src 'self' " + string.Join(" ", scriptHashes),
                "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
                "font-src 'self' https://fonts.gstatic.com data:",
                $"img-src 'self' data: blob: {media}",
                $"media-src 'self' blob: {media}",
                $"connect-src 'self' {media}",
                "object-src 'none'",
                "base-uri 'self'",
                "form-action 'self'",
                "frame-ancestors 'none'");
        }

        /// <summary>'sha256-…' каждого &lt;script&gt; без src. Переводы строк — как их видит браузер (только \n).</summary>
        private IEnumerable<string> InlineScriptHashes()
        {
            if (!File.Exists(_indexPath)) return [];
            var html = File.ReadAllText(_indexPath).Replace("\r\n", "\n").Replace('\r', '\n');
            return InlineScript().Matches(html)
                .Select(m => "'sha256-" + Convert.ToBase64String(SHA256.HashData(Encoding.UTF8.GetBytes(m.Groups[1].Value))) + "'")
                .Distinct()
                .ToList();
        }

        [GeneratedRegex(@"<script(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)</script>", RegexOptions.IgnoreCase)]
        private static partial Regex InlineScript();
    }
}
