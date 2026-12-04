using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

/// <summary>
/// История прослушиваний пользователя для медиатеки — одна на всех его устройствах. Берётся из Listens:
/// в историю попадает то, что засчитано как прослушивание (см. README, «Прослушивания»).
/// </summary>
[ApiController]
[Route("api/history")]
public class HistoryController(EchoDbContext db, TokenService tokens) : EchoControllerBase(db, tokens)
{
    /// <summary>Сколько последних прослушиваний отдаётся по умолчанию и самое большее.</summary>
    private const int DefaultLimit = 200;
    private const int MaxLimit = 500;

    /// <summary>Последние прослушивания, свежие — первыми: [{ trackID, listenedAt (UTC) }].</summary>
    [HttpGet]
    public async Task<IActionResult> Get([FromQuery] int limit = DefaultLimit)
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы увидеть историю" });

        // Строки дат в формате DbTime сравниваются как даты
        var from = me.HistoryClearedAt ?? "";
        var rows = await Db.Listens.AsNoTracking()
            .Where(l => l.UserID == me.UserID && string.Compare(l.ListenedAt, from) > 0)
            .OrderByDescending(l => l.ListenID)
            .Take(Math.Clamp(limit, 1, MaxLimit))
            .Select(l => new { l.TrackID, l.ListenedAt })
            .ToListAsync();
        return Ok(rows);
    }

    /// <summary>
    /// «Очистить историю»: список в медиатеке начинается заново с этого момента. Сами прослушивания
    /// не удаляются — по ним считаются счётчики треков, слушатели исполнителей и рекомендации.
    /// </summary>
    [HttpDelete]
    public async Task<IActionResult> Clear()
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы очистить историю" });

        me.HistoryClearedAt = DbTime.Now();
        await Db.SaveChangesAsync();
        return Ok(new { message = "История очищена" });
    }
}
