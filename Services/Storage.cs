/// <summary>
/// Картинки, которые пользователи загружают со своего устройства, — на самом сервере (wwwroot):
///   /avatars/… — аватары (физически в wwwroot/uploads);
///   /covers/…  — свои обложки плейлистов (wwwroot/covers).
/// Доступа к облаку у обычного пользователя нет, поэтому эти картинки хранит сервер; медиа каталога
/// (аудио, обложки альбомов, аватары исполнителей) модератор по-прежнему задаёт ссылками (CloudUrl).
/// Когда картинку меняют или удаляют владельца, файл стирается с диска. Внешние ссылки не трогаются.
/// </summary>
public static class LocalFiles
{
    public const long MaxImageBytes = 5 * 1024 * 1024;
    private static readonly string[] ImageTypes = ["image/jpeg", "image/png", "image/gif", "image/webp"];
    private const string NotAnImage = "Допустимы изображения: jpg, png, gif, webp";

    /// <summary>Папка внутри wwwroot: uploads (аватары) или covers (обложки плейлистов).</summary>
    public static string Folder(IWebHostEnvironment env, string name) => Path.Combine(env.ContentRootPath, "wwwroot", name);

    /// <summary>Первая проверка до чтения файла: есть ли он, не слишком ли большой и заявлен ли как картинка. null — подходит.</summary>
    public static string? ImageFileError(IFormFile? file)
    {
        if (file == null || file.Length == 0) return "Файл не выбран или пуст";
        if (file.Length > MaxImageBytes) return $"Картинка слишком большая (максимум {MaxImageBytes / 1024 / 1024} МБ)";
        return ImageTypes.Contains(file.ContentType, StringComparer.OrdinalIgnoreCase) ? null : NotAnImage;
    }

    /// <summary>Сохраняет аватар и возвращает его адрес /avatars/… (см. SaveImageAsync).</summary>
    public static Task<(string? Url, string? Error)> SaveAvatarAsync(IWebHostEnvironment env, IFormFile file, CancellationToken ct = default) =>
        SaveImageAsync(env, file, "uploads", "/avatars/", ct);

    /// <summary>Сохраняет обложку плейлиста и возвращает её адрес /covers/… (см. SaveImageAsync).</summary>
    public static Task<(string? Url, string? Error)> SaveCoverAsync(IWebHostEnvironment env, IFormFile file, CancellationToken ct = default) =>
        SaveImageAsync(env, file, "covers", "/covers/", ct);

    /// <summary>
    /// Сохраняет картинку в папку wwwroot/folder под случайным именем. Тип файла определяется по
    /// сигнатуре в начале содержимого: тип и расширение из запроса подделываются легко, а под видом
    /// картинки можно прислать HTML или SVG со скриптом. Расширение на диске — по настоящему типу.
    /// </summary>
    private static async Task<(string? Url, string? Error)> SaveImageAsync(IWebHostEnvironment env, IFormFile file, string folder, string urlPrefix, CancellationToken ct)
    {
        var header = new byte[12];
        int read;
        await using (var input = file.OpenReadStream())
            read = await input.ReadAtLeastAsync(header, header.Length, throwOnEndOfStream: false, ct);

        var ext = ImageExtension(header.AsSpan(0, read));
        if (ext == null) return (null, NotAnImage);

        var dir = Folder(env, folder);
        Directory.CreateDirectory(dir);

        var name = Guid.NewGuid().ToString("N") + ext;
        await using (var stream = File.Create(Path.Combine(dir, name)))
            await file.CopyToAsync(stream, ct);
        return (urlPrefix + name, null);
    }

    /// <summary>Расширение по «магическим байтам» JPEG, PNG, GIF и WebP; null — не картинка из списка.</summary>
    private static string? ImageExtension(ReadOnlySpan<byte> h)
    {
        if (h.Length >= 3 && h[0] == 0xFF && h[1] == 0xD8 && h[2] == 0xFF) return ".jpg";
        if (h.Length >= 8 && h[..8].SequenceEqual(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A })) return ".png";
        if (h.Length >= 6 && (h[..6].SequenceEqual("GIF87a"u8) || h[..6].SequenceEqual("GIF89a"u8))) return ".gif";
        if (h.Length >= 12 && h[..4].SequenceEqual("RIFF"u8) && h[8..12].SequenceEqual("WEBP"u8)) return ".webp";
        return null;
    }

    /// <summary>Удаляет обложку, если ссылка указывает на наш /covers/ (внешние ссылки не трогаем).</summary>
    public static void DeleteCover(IWebHostEnvironment env, string? url)
    {
        if (string.IsNullOrEmpty(url) || !url.StartsWith("/covers/", StringComparison.Ordinal)) return;
        Remove(Folder(env, "covers"), url);
    }

    /// <summary>Удаляет аватар, если он загружен на сервер (/avatars/…); ссылки на облако не трогаем.</summary>
    public static void DeleteAvatar(IWebHostEnvironment env, string? url)
    {
        if (string.IsNullOrEmpty(url) || !url.StartsWith("/avatars/", StringComparison.Ordinal)) return;
        Remove(Folder(env, "uploads"), url);
    }

    private static void Remove(string folder, string url)
    {
        try
        {
            // Берём только имя файла: ссылка не должна выводить за пределы папки
            var name = Path.GetFileName(Uri.UnescapeDataString(url.Split('?', '#')[0]));
            if (string.IsNullOrEmpty(name)) return;

            var path = Path.Combine(folder, name);
            if (File.Exists(path)) File.Delete(path);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }
}
