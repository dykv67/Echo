using Microsoft.AspNetCore.StaticFiles;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.FileProviders;

/// <summary>Сборка конвейера запросов: блокировки, статика, фронтенд.</summary>
public static class Pipeline
{
    /// <summary>
    /// Заблокированный пользователь может только читать каталог, как гость: его токен мог остаться
    /// с прошлого входа, поэтому все изменяющие запросы к API отсекаются здесь централизованно.
    /// Вход и регистрация проверяют блокировку сами, а скачивание — не «чтение», а действие пользователя.
    /// </summary>
    public static WebApplication UseBanGuard(this WebApplication app)
    {
        app.Use(async (context, next) =>
        {
            var path = context.Request.Path;
            var isRead = HttpMethods.IsGet(context.Request.Method) && !(path.Value ?? "").EndsWith("/download", StringComparison.OrdinalIgnoreCase);
            var guarded = path.StartsWithSegments("/api") && !path.StartsWithSegments("/api/auth") && !isRead;

            if (guarded)
            {
                var userId = context.RequestServices.GetRequiredService<TokenService>().GetUserId(context.Request);
                if (userId != null)
                {
                    var db = context.RequestServices.GetRequiredService<EchoDbContext>();
                    var user = await db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.UserID == userId.Value);
                    var ban = user == null ? null : ApiAuth.BanBody(user);
                    if (ban != null)
                    {
                        // тот же ответ, что у контроллеров: текст и подробности блокировки
                        context.Response.StatusCode = StatusCodes.Status403Forbidden;
                        await context.Response.WriteAsJsonAsync(ban);
                        return;
                    }
                }
            }

            await next();
        });
        return app;
    }

    /// <summary>Картинки, загруженные пользователями: обложки плейлистов из wwwroot (/covers/…) и аватары по адресу /avatars/….</summary>
    public static WebApplication UseMediaFiles(this WebApplication app)
    {
        var types = new FileExtensionContentTypeProvider();
        types.Mappings[".webp"] = "image/webp";
        app.UseStaticFiles(new StaticFileOptions { ContentTypeProvider = types });

        var avatars = LocalFiles.Folder(app.Environment, "uploads");
        Directory.CreateDirectory(avatars);
        app.UseStaticFiles(new StaticFileOptions
        {
            FileProvider = new PhysicalFileProvider(avatars),
            RequestPath = "/avatars"
        });
        return app;
    }

    /// <summary>
    /// Одностраничный фронтенд лежит в корне проекта. Отдаём только эти файлы по списку: база,
    /// настройки, secrets.json и ключи лежат рядом и не должны быть доступны по HTTP.
    /// </summary>
    public static WebApplication MapFrontend(this WebApplication app)
    {
        var files = new Dictionary<string, string>
        {
            ["index.html"] = "text/html; charset=utf-8",
            ["script.js"] = "text/javascript; charset=utf-8",
            ["lang-uk.js"] = "text/javascript; charset=utf-8",   // словарь украинского языка
            ["styles.css"] = "text/css; charset=utf-8"
        };

        foreach (var (file, contentType) in files)
        {
            var fullPath = Path.Combine(app.Environment.ContentRootPath, file);
            app.MapGet("/" + file, () => Results.File(fullPath, contentType));
        }

        var index = Path.Combine(app.Environment.ContentRootPath, "index.html");
        app.MapGet("/", () => Results.File(index, files["index.html"]));
        return app;
    }
}
