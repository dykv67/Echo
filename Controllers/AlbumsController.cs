using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

/// <summary>Альбомы: каталог для всех и управление для модератора.</summary>
[ApiController]
[Route("api/albums")]
public class AlbumsController(EchoDbContext db, TokenService tokens, IWebHostEnvironment env)
    : EchoControllerBase(db, tokens)
{
    [HttpGet]
    public async Task<IActionResult> GetAllAlbums() => Ok(await Db.Albums.AsNoTracking().ToListAsync());

    [HttpGet("{id}")]
    public async Task<IActionResult> GetAlbum(int id)
    {
        var album = await Db.Albums.FindAsync(id);
        return album == null ? NotFound(new { message = "Альбом не найден" }) : Ok(album);
    }

    // ===== Управление каталогом (модератор) =====

    [HttpPost]
    public async Task<IActionResult> CreateAlbum([FromBody] AlbumSaveDto dto)
    {
        var (_, denied) = await RequireModeratorAsync();
        if (denied != null) return denied;

        var title = TextInput.Required(dto.Title);
        if (title.Length == 0)
            return BadRequest(new { message = "Укажите название альбома" });
        if (dto.ArtistID == null || !await Db.Artists.AnyAsync(a => a.ArtistID == dto.ArtistID.Value))
            return BadRequest(new { message = "Выберите исполнителя" });

        var coverUrl = TextInput.Clean(dto.CoverUrl);
        if (CloudUrl.Error(coverUrl, "обложку") is { } coverError)
            return BadRequest(new { message = coverError });

        var customColor = TextInput.Clean(dto.CustomColor);
        if (CustomColorError(customColor) is { } colorError)
            return BadRequest(new { message = colorError });

        var album = new Album
        {
            Title = title,
            ArtistID = dto.ArtistID.Value,
            ReleaseDate = TextInput.Clean(dto.ReleaseDate) ?? DbTime.Today(),
            CoverUrl = coverUrl,
            Color = TextInput.Clean(dto.Color),
            CustomColor = customColor?.ToLowerInvariant(),
            Status = "Released"
        };

        Db.Albums.Add(album);
        await Db.SaveChangesAsync();
        return Ok(album);
    }

    /// <summary>
    /// Частичное изменение: null — поле не меняется, пустая строка очищает обложку и цвет
    /// (у CustomColor — возвращает цвет по обложке).
    /// </summary>
    [HttpPut("{id:int}")]
    public async Task<IActionResult> UpdateAlbum(int id, [FromBody] AlbumSaveDto dto)
    {
        var (_, denied) = await RequireModeratorAsync();
        if (denied != null) return denied;

        var album = await Db.Albums.FirstOrDefaultAsync(a => a.AlbumID == id);
        if (album == null)
            return NotFound(new { message = "Альбом не найден" });

        if (dto.Title != null)
        {
            var title = dto.Title.Trim();
            if (title.Length == 0)
                return BadRequest(new { message = "Название не может быть пустым" });
            album.Title = title;
        }

        var artistChanged = false;
        if (dto.ArtistID != null)
        {
            if (!await Db.Artists.AnyAsync(a => a.ArtistID == dto.ArtistID.Value))
                return BadRequest(new { message = "Исполнитель не найден" });
            artistChanged = album.ArtistID != dto.ArtistID.Value;
            album.ArtistID = dto.ArtistID.Value;
        }

        if (dto.ReleaseDate != null) album.ReleaseDate = TextInput.Clean(dto.ReleaseDate);
        if (dto.Color != null) album.Color = TextInput.Clean(dto.Color);

        if (dto.CustomColor != null)
        {
            var customColor = TextInput.Clean(dto.CustomColor);
            if (CustomColorError(customColor) is { } colorError)
                return BadRequest(new { message = colorError });
            album.CustomColor = customColor?.ToLowerInvariant();
        }

        string? replacedCover = null;
        if (dto.CoverUrl != null)
        {
            var cover = TextInput.Clean(dto.CoverUrl);
            if (cover != album.CoverUrl)
            {
                if (CloudUrl.Error(cover, "обложку") is { } coverError)
                    return BadRequest(new { message = coverError });
                replacedCover = album.CoverUrl;
                album.CoverUrl = cover;
            }
        }

        await Db.SaveChangesAsync();
        // Новый исполнитель альбома — основной у его треков: среди приглашённых ему больше не место
        if (artistChanged) await TrackFeats.RemoveMainArtistAsync(Db, id, album.ArtistID);
        LocalFiles.DeleteCover(env, replacedCover);   // старый файл — только после успешного сохранения
        return Ok(album);
    }

    /// <summary>
    /// Порядок треков альбома (перетаскивание на странице альбома): в запросе — все треки альбома
    /// в новом порядке. Неполный или чужой список отклоняется — иначе часть треков осталась бы без места.
    /// </summary>
    [HttpPut("{id:int}/tracks/order")]
    public async Task<IActionResult> SetTrackOrder(int id, [FromBody] TrackIdsDto dto)
    {
        var (_, denied) = await RequireModeratorAsync();
        if (denied != null) return denied;

        if (!await Db.Albums.AnyAsync(a => a.AlbumID == id))
            return NotFound(new { message = "Альбом не найден" });

        var tracks = await Db.Tracks.Where(t => t.AlbumID == id).ToListAsync();
        var order = (dto.TrackIds ?? new List<int>()).Distinct().ToList();
        if (order.Count != tracks.Count || tracks.Any(t => !order.Contains(t.TrackID)))
            return BadRequest(new { message = "Состав альбома изменился. Обновите страницу и повторите" });

        foreach (var track in tracks) track.Position = order.IndexOf(track.TrackID) + 1;
        await Db.SaveChangesAsync();
        return Ok(new { message = "Порядок треков сохранён" });
    }

    /// <summary>Удаляет альбом вместе с треками; загруженную обложку — после успешного изменения базы.</summary>
    [HttpDelete("{id:int}")]
    public async Task<IActionResult> DeleteAlbum(int id, [FromBody] PasswordDto? dto = null)
    {
        var (_, denied) = await RequireModeratorAsync(dto?.Password);
        if (denied != null) return denied;

        if (!await Db.Albums.AnyAsync(a => a.AlbumID == id))
            return NotFound(new { message = "Альбом не найден" });

        var files = await CatalogCleanup.RemoveAlbumsAsync(Db, [id]);
        files.ForEach(url => LocalFiles.DeleteCover(env, url));

        return Ok(new { message = "Альбом удалён" });
    }

    /// <summary>Свой цвет альбома: пусто (цвет по обложке) или ровно "#rrggbb". Текст ошибки или null.</summary>
    private static string? CustomColorError(string? color) =>
        color == null || (color.Length == 7 && color[0] == '#' && color.Skip(1).All(char.IsAsciiHexDigit))
            ? null
            : "Цвет альбома — в формате #rrggbb";
}

/// <summary>Альбом из формы модератора. CustomColor — свой цвет "#rrggbb" (пустая строка — цвет по обложке).</summary>
public record AlbumSaveDto(string? Title, int? ArtistID, string? ReleaseDate, string? CoverUrl, string? Color, string? CustomColor = null);
