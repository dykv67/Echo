/// <summary>
/// Медиафайлы — аудио треков, обложки, аватары — хранятся в облаке; в базу записывается ссылка,
/// и проверяется она здесь.
///
/// Принимаются только https-ссылки на разрешённые хранилища (Media:Hosts в appsettings.json,
/// по умолчанию Cloudinary). Иначе любой пользователь мог бы поставить аватаром или обложкой
/// картинку со своего сервера и собирать IP-адреса всех, кто открывает страницу. Тот же список
/// попадает в Content-Security-Policy (Security.ContentSecurityPolicy) — браузер сам не станет
/// загружать медиа откуда-то ещё.
/// </summary>
public static class CloudUrl
{
    private static string[] _hosts = ["res.cloudinary.com"];

    /// <summary>Разрешённые хосты; "*.example.com" — любой поддомен.</summary>
    public static IReadOnlyList<string> Hosts => _hosts;

    /// <summary>Читает Media:Hosts при запуске; пустой список оставляет значение по умолчанию.</summary>
    public static void Configure(IConfiguration config)
    {
        var hosts = (config.GetSection("Media:Hosts").Get<string[]>() ?? [])
            .Select(h => h.Trim().ToLowerInvariant())
            .Where(h => h.Length > 0)
            .Distinct()
            .ToArray();
        if (hosts.Length > 0) _hosts = hosts;
    }

    /// <summary>Абсолютная ссылка http(s) без логина и пароля внутри — для уже сохранённых ссылок.</summary>
    public static bool TryParseAny(string? url, out Uri uri) =>
        Uri.TryCreate(url, UriKind.Absolute, out uri!)
        && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)
        && string.IsNullOrEmpty(uri.UserInfo);

    /// <summary>Ссылка, которую можно сохранить: https и хост из разрешённого списка.</summary>
    public static bool TryParse(string? url, out Uri uri) =>
        TryParseAny(url, out uri) && uri.Scheme == Uri.UriSchemeHttps && IsAllowedHost(uri.Host);

    public static bool IsAllowedHost(string host) =>
        _hosts.Any(h => h.StartsWith("*.", StringComparison.Ordinal)
            ? host.EndsWith(h[1..], StringComparison.OrdinalIgnoreCase)
            : host.Equals(h, StringComparison.OrdinalIgnoreCase));

    /// <summary>
    /// Текст ошибки для пользователя или null. Пустое значение (null после TextInput.Clean) допустимо:
    /// оно означает «без картинки» / «без аудио». what — что за файл, в винительном падеже: «обложку», «аудио».
    /// </summary>
    public static string? Error(string? url, string what)
    {
        if (url == null || TryParse(url, out _)) return null;
        if (!TryParseAny(url, out var uri) || uri.Scheme != Uri.UriSchemeHttps)
            return $"Укажите ссылку на {what} в облаке (https://…)";
        return "Разрешены только ссылки на " + string.Join(", ", _hosts);
    }
}
