using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

/// <summary>
/// «Не рекомендовать»: треки и исполнители, которых пользователь убрал из своих подборок,
/// автопродолжения и радио (учитывает Recommender). Слушать их самому по-прежнему можно.
/// </summary>
/// <remarks>Повторная отметка и снятие несуществующей — не ошибки: операции идемпотентны.</remarks>
[ApiController]
[Route("api/dislikes")]
public class DislikesController(EchoDbContext db, TokenService tokens) : EchoControllerBase(db, tokens)
{
    /// <summary>Больше отметок у одного пользователя не бывает — защита от мусорных запросов.</summary>
    private const int MaxPerUser = 2000;

    /// <summary>Всё, что пользователь убрал из рекомендаций: { tracks: [id…], artists: [id…] }, свежие — первыми.</summary>
    [HttpGet]
    public async Task<IActionResult> Get()
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы настраивать рекомендации" });

        var tracks = await Db.TrackDislikes.AsNoTracking()
            .Where(d => d.UserID == me.UserID)
            .OrderByDescending(d => d.AddedAt)
            .Select(d => d.TrackID)
            .ToListAsync();
        var artists = await Db.ArtistDislikes.AsNoTracking()
            .Where(d => d.UserID == me.UserID)
            .OrderByDescending(d => d.AddedAt)
            .Select(d => d.ArtistID)
            .ToListAsync();
        return Ok(new { tracks, artists });
    }

    /// <summary>«Не рекомендовать» трек.</summary>
    [HttpPut("tracks/{trackId:int}")]
    public async Task<IActionResult> HideTrack(int trackId)
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы настраивать рекомендации" });
        if (!await Db.Tracks.AnyAsync(t => t.TrackID == trackId))
            return NotFound(new { message = "Трек не найден" });

        if (!await Db.TrackDislikes.AnyAsync(d => d.UserID == me.UserID && d.TrackID == trackId))
        {
            if (await Db.TrackDislikes.CountAsync(d => d.UserID == me.UserID) >= MaxPerUser)
                return BadRequest(new { message = "Слишком много скрытых треков. Верните часть в рекомендации" });
            Db.TrackDislikes.Add(new TrackDislike { UserID = me.UserID, TrackID = trackId });
            await Db.SaveChangesAsync();
        }
        return Ok(new { message = "Трек больше не будет рекомендоваться" });
    }

    /// <summary>Вернуть трек в рекомендации.</summary>
    [HttpDelete("tracks/{trackId:int}")]
    public async Task<IActionResult> ShowTrack(int trackId)
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы настраивать рекомендации" });

        await Db.TrackDislikes.Where(d => d.UserID == me.UserID && d.TrackID == trackId).ExecuteDeleteAsync();
        return Ok(new { message = "Трек возвращён в рекомендации" });
    }

    /// <summary>«Не рекомендовать» исполнителя: из подборок уходят его треки и те, где он приглашён.</summary>
    [HttpPut("artists/{artistId:int}")]
    public async Task<IActionResult> HideArtist(int artistId)
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы настраивать рекомендации" });
        if (!await Db.Artists.AnyAsync(a => a.ArtistID == artistId))
            return NotFound(new { message = "Исполнитель не найден" });

        if (!await Db.ArtistDislikes.AnyAsync(d => d.UserID == me.UserID && d.ArtistID == artistId))
        {
            if (await Db.ArtistDislikes.CountAsync(d => d.UserID == me.UserID) >= MaxPerUser)
                return BadRequest(new { message = "Слишком много скрытых исполнителей. Верните часть в рекомендации" });
            Db.ArtistDislikes.Add(new ArtistDislike { UserID = me.UserID, ArtistID = artistId });
            await Db.SaveChangesAsync();
        }
        return Ok(new { message = "Исполнитель больше не будет рекомендоваться" });
    }

    /// <summary>Вернуть исполнителя в рекомендации.</summary>
    [HttpDelete("artists/{artistId:int}")]
    public async Task<IActionResult> ShowArtist(int artistId)
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы настраивать рекомендации" });

        await Db.ArtistDislikes.Where(d => d.UserID == me.UserID && d.ArtistID == artistId).ExecuteDeleteAsync();
        return Ok(new { message = "Исполнитель возвращён в рекомендации" });
    }
}
