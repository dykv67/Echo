using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

/// <summary>Медиатека пользователя: избранные треки, понравившиеся альбомы и исполнители.</summary>
/// <remarks>Повторный лайк и снятие несуществующего лайка — не ошибки: операции идемпотентны.</remarks>
[ApiController]
[Route("api/favorites")]
public class FavoritesController(EchoDbContext db, TokenService tokens) : EchoControllerBase(db, tokens)
{
    // ===== Треки =====

    /// <summary>ID избранных треков; последний добавленный — первым.</summary>
    [HttpGet]
    public async Task<IActionResult> GetFavorites()
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы увидеть избранное" });

        var ids = await Db.Favorites
            .Where(f => f.UserID == me.UserID)
            .OrderByDescending(f => f.AddedAt)
            .Select(f => f.TrackID)
            .ToListAsync();
        return Ok(ids);
    }

    [HttpPut("{trackId:int}")]
    public async Task<IActionResult> AddFavorite(int trackId)
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы добавить трек в избранное" });
        if (!await Db.Tracks.AnyAsync(t => t.TrackID == trackId))
            return NotFound(new { message = "Трек не найден" });

        if (!await Db.Favorites.AnyAsync(f => f.UserID == me.UserID && f.TrackID == trackId))
        {
            Db.Favorites.Add(new Favorite { UserID = me.UserID, TrackID = trackId });
            await Db.SaveChangesAsync();
        }
        return Ok(new { message = "Добавлено в избранное" });
    }

    [HttpDelete("{trackId:int}")]
    public async Task<IActionResult> RemoveFavorite(int trackId)
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы изменить избранное" });

        await Db.Favorites.Where(f => f.UserID == me.UserID && f.TrackID == trackId).ExecuteDeleteAsync();
        return Ok(new { message = "Удалено из избранного" });
    }

    // ===== Альбомы =====

    /// <summary>ID понравившихся альбомов (только существующих); последний лайк — первым.</summary>
    [HttpGet("albums")]
    public async Task<IActionResult> GetAlbumLikes()
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы увидеть понравившиеся альбомы" });

        var ids = await (
            from l in Db.AlbumLikes.AsNoTracking()
            join a in Db.Albums.AsNoTracking() on l.AlbumID equals a.AlbumID
            where l.UserID == me.UserID
            orderby l.AddedAt descending
            select l.AlbumID).ToListAsync();
        return Ok(ids);
    }

    [HttpPut("albums/{albumId:int}")]
    public async Task<IActionResult> LikeAlbum(int albumId)
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы ставить лайки" });
        if (!await Db.Albums.AnyAsync(a => a.AlbumID == albumId))
            return NotFound(new { message = "Альбом не найден" });

        if (!await Db.AlbumLikes.AnyAsync(l => l.UserID == me.UserID && l.AlbumID == albumId))
        {
            Db.AlbumLikes.Add(new AlbumLike { UserID = me.UserID, AlbumID = albumId });
            await Db.SaveChangesAsync();
        }
        return Ok(new { message = "Альбом добавлен в медиатеку" });
    }

    [HttpDelete("albums/{albumId:int}")]
    public async Task<IActionResult> UnlikeAlbum(int albumId)
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы изменить медиатеку" });

        await Db.AlbumLikes.Where(l => l.UserID == me.UserID && l.AlbumID == albumId).ExecuteDeleteAsync();
        return Ok(new { message = "Альбом убран из медиатеки" });
    }

    // ===== Исполнители =====

    [HttpGet("artists")]
    public async Task<IActionResult> GetArtistLikes()
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы увидеть понравившихся исполнителей" });

        var ids = await (
            from l in Db.ArtistLikes.AsNoTracking()
            join a in Db.Artists.AsNoTracking() on l.ArtistID equals a.ArtistID
            where l.UserID == me.UserID
            orderby l.AddedAt descending
            select l.ArtistID).ToListAsync();
        return Ok(ids);
    }

    [HttpPut("artists/{artistId:int}")]
    public async Task<IActionResult> LikeArtist(int artistId)
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы ставить лайки" });
        if (!await Db.Artists.AnyAsync(a => a.ArtistID == artistId))
            return NotFound(new { message = "Исполнитель не найден" });

        if (!await Db.ArtistLikes.AnyAsync(l => l.UserID == me.UserID && l.ArtistID == artistId))
        {
            Db.ArtistLikes.Add(new ArtistLike { UserID = me.UserID, ArtistID = artistId });
            await Db.SaveChangesAsync();
        }
        return Ok(new { message = "Исполнитель добавлен в медиатеку" });
    }

    [HttpDelete("artists/{artistId:int}")]
    public async Task<IActionResult> UnlikeArtist(int artistId)
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы изменить медиатеку" });

        await Db.ArtistLikes.Where(l => l.UserID == me.UserID && l.ArtistID == artistId).ExecuteDeleteAsync();
        return Ok(new { message = "Исполнитель убран из медиатеки" });
    }
}
