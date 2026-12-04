using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

/// <summary>Исполнители: каталог со счётчиками слушателей и управление для модератора.</summary>
[ApiController]
[Route("api/artists")]
public class ArtistsController(EchoDbContext db, TokenService tokens, IWebHostEnvironment env)
    : EchoControllerBase(db, tokens)
{
    /// <summary>
    /// Слушатели считаются заново на каждый запрос, а не берутся из колонки: так тот, кто не слушал
    /// исполнителя больше месяца, сам выпадает из счётчика. Для всего списка — один общий запрос.
    /// </summary>
    [HttpGet]
    public async Task<IActionResult> GetAllArtists()
    {
        var artists = await Db.Artists.AsNoTracking().OrderBy(a => a.ArtistID).ToListAsync();
        var stats = await ListenStats.ForAllArtistsAsync(Db);
        return Ok(artists.Select(a => ToDto(a, stats.GetValueOrDefault(a.ArtistID))).ToList());
    }

    [HttpGet("{id}")]
    public async Task<IActionResult> GetArtist(int id)
    {
        var artist = await Db.Artists.AsNoTracking().FirstOrDefaultAsync(a => a.ArtistID == id);
        return artist == null ? NotFound(new { message = "Исполнитель не найден" }) : Ok(await ToDtoAsync(artist));
    }

    /// <summary>Похожие исполнители для страницы исполнителя: { artists: [id…] } (алгоритм — SimilarArtists).</summary>
    [HttpGet("{id:int}/similar")]
    [EnableRateLimiting(Security.Limits.Heavy)]   // читает прослушивания всех слушателей
    public async Task<IActionResult> GetSimilar(int id, [FromQuery] int count = 6) =>
        Ok(new { artists = await SimilarArtists.ForAsync(Db, id, count) });

    // ===== Управление каталогом (модератор) =====

    [HttpPost]
    public async Task<IActionResult> CreateArtist([FromBody] ArtistSaveDto dto)
    {
        var (_, denied) = await RequireModeratorAsync();
        if (denied != null) return denied;

        var name = TextInput.Required(dto.Name);
        if (name.Length == 0)
            return BadRequest(new { message = "Укажите имя исполнителя" });
        if (await NameTakenAsync(name))
            return BadRequest(new { message = "Исполнитель с таким именем уже есть" });

        var avatarUrl = TextInput.Clean(dto.AvatarUrl);
        if (CloudUrl.Error(avatarUrl, "аватар") is { } avatarError)
            return BadRequest(new { message = avatarError });

        var artist = new Artist
        {
            Name = name,
            Description = TextInput.Clean(dto.Description),
            AvatarUrl = avatarUrl,
            SocialLinks = TextInput.Clean(dto.SocialLinks),
            MonthlyListeners = 0
        };

        Db.Artists.Add(artist);
        await Db.SaveChangesAsync();
        return Ok(await ToDtoAsync(artist));
    }

    /// <summary>Частичное изменение: null — поле не меняется, пустая строка очищает поле.</summary>
    [HttpPut("{id:int}")]
    public async Task<IActionResult> UpdateArtist(int id, [FromBody] ArtistSaveDto dto)
    {
        var (_, denied) = await RequireModeratorAsync();
        if (denied != null) return denied;

        var artist = await Db.Artists.FirstOrDefaultAsync(a => a.ArtistID == id);
        if (artist == null)
            return NotFound(new { message = "Исполнитель не найден" });

        string? oldName = null;
        if (dto.Name != null)
        {
            var name = dto.Name.Trim();
            if (name.Length == 0)
                return BadRequest(new { message = "Имя не может быть пустым" });

            if (name != artist.Name)
            {
                if (await NameTakenAsync(name, id))
                    return BadRequest(new { message = "Исполнитель с таким именем уже есть" });
                oldName = artist.Name;
                artist.Name = name;
            }
        }

        if (dto.Description != null) artist.Description = TextInput.Clean(dto.Description);
        if (dto.SocialLinks != null) artist.SocialLinks = TextInput.Clean(dto.SocialLinks);

        string? replacedAvatar = null;
        if (dto.AvatarUrl != null)
        {
            var avatar = TextInput.Clean(dto.AvatarUrl);
            if (avatar != artist.AvatarUrl)
            {
                if (CloudUrl.Error(avatar, "аватар") is { } avatarError)
                    return BadRequest(new { message = avatarError });
                replacedAvatar = artist.AvatarUrl;
                artist.AvatarUrl = avatar;
            }
        }

        // Переименование — уже после всех проверок и одной транзакцией с самим исполнителем
        await using var transaction = await Db.Database.BeginTransactionAsync();
        await Db.SaveChangesAsync();
        if (oldName != null)
        {
            // У треков имя исполнителя хранится текстом — переименовываем и там, иначе подписи разойдутся:
            // у его собственных треков и там, где он приглашён
            await Db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE Tracks SET ArtistName = {artist.Name}
                WHERE ArtistName = {oldName} AND AlbumID IN (SELECT AlbumID FROM Albums WHERE ArtistID = {id})
                """);
            await TrackFeats.RenameAsync(Db, id, artist.Name);
        }
        await transaction.CommitAsync();

        LocalFiles.DeleteCover(env, replacedAvatar);   // старый файл — только после успешного сохранения
        return Ok(await ToDtoAsync(artist));
    }

    /// <summary>
    /// Объединяет исполнителя {id} с исполнителем Into: всё, что относилось к первому, переходит ко
    /// второму, первый удаляется (ArtistMerge). Действие необратимо, поэтому нужен пароль модератора.
    /// </summary>
    [HttpPost("{id:int}/merge")]
    public async Task<IActionResult> MergeArtist(int id, [FromBody] MergeArtistDto dto)
    {
        var (_, denied) = await RequireModeratorAsync(dto.Password);
        if (denied != null) return denied;

        if (dto.Into == id)
            return BadRequest(new { message = "Выберите другого исполнителя" });
        var source = await Db.Artists.FirstOrDefaultAsync(a => a.ArtistID == id);
        var target = await Db.Artists.FirstOrDefaultAsync(a => a.ArtistID == dto.Into);
        if (source == null || target == null)
            return NotFound(new { message = "Исполнитель не найден" });

        var unusedAvatar = await ArtistMerge.MergeAsync(Db, source, target);
        LocalFiles.DeleteCover(env, unusedAvatar);   // файл — только после успешного сохранения

        // Кэш слушателей — уже с прослушиваниями обоих
        target.MonthlyListeners = await ListenStats.MonthlyAsync(Db, target.ArtistID);
        await Db.SaveChangesAsync();
        return Ok(await ToDtoAsync(target));
    }

    /// <summary>
    /// Удаляет исполнителя со всеми альбомами, треками, лайками и статистикой; из чужих треков, где он
    /// приглашён, он тоже уходит.
    /// </summary>
    [HttpDelete("{id:int}")]
    public async Task<IActionResult> DeleteArtist(int id, [FromBody] PasswordDto? dto = null)
    {
        var (_, denied) = await RequireModeratorAsync(dto?.Password);
        if (denied != null) return denied;

        var artist = await Db.Artists.FirstOrDefaultAsync(a => a.ArtistID == id);
        if (artist == null)
            return NotFound(new { message = "Исполнитель не найден" });

        var albumIds = await Db.Albums.Where(a => a.ArtistID == id).Select(a => a.AlbumID).ToListAsync();
        var files = await CatalogCleanup.RemoveAlbumsAsync(Db, albumIds);

        await Db.ArtistLikes.Where(l => l.ArtistID == id).ExecuteDeleteAsync();
        await Db.ArtistDislikes.Where(d => d.ArtistID == id).ExecuteDeleteAsync();
        await Db.Listens.Where(l => l.ArtistID == id).ExecuteDeleteAsync();
        await Db.GuestListens.Where(l => l.ArtistID == id).ExecuteDeleteAsync();
        await Db.Skips.Where(s => s.ArtistID == id).ExecuteDeleteAsync();
        await TrackFeats.RemoveArtistAsync(Db, id);
        files.Add(artist.AvatarUrl);
        Db.Artists.Remove(artist);
        await Db.SaveChangesAsync();

        files.ForEach(url => LocalFiles.DeleteCover(env, url));
        return Ok(new { message = "Исполнитель удалён" });
    }

    /// <summary>
    /// Имя уже занято другим исполнителем (регистр и лишние пробелы не важны): иначе одно имя в «При участии»
    /// вело бы к двум разным страницам.
    /// </summary>
    private async Task<bool> NameTakenAsync(string name, int exceptId = 0) =>
        (await Db.Artists.AsNoTracking().Where(a => a.ArtistID != exceptId).Select(a => a.Name).ToListAsync())
            .Any(other => TrackFeats.SameName(other, name));

    private async Task<object> ToDtoAsync(Artist a) =>
        ToDto(a, (await ListenStats.MonthlyAsync(Db, a.ArtistID), await ListenStats.WeeklyPlaysAsync(Db, a.ArtistID)));

    private static object ToDto(Artist a, (int Monthly, int Weekly) stats) => new
    {
        a.ArtistID,
        a.Name,
        a.Description,
        a.AvatarUrl,
        MonthlyListeners = stats.Monthly,
        WeeklyPlays = stats.Weekly,
        a.SocialLinks
    };
}

public record ArtistSaveDto(string? Name, string? Description, string? AvatarUrl, string? SocialLinks);

/// <summary>Объединение исполнителей: Into — с кем объединить, Password — пароль модератора.</summary>
public record MergeArtistDto(int Into, string? Password);
