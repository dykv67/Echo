using Microsoft.AspNetCore.Mvc;

/// <summary>Статистика сайта для модераторов (вкладка «Статистика» в панели модератора).</summary>
[ApiController]
[Route("api/mod/stats")]
public class StatsController(EchoDbContext db, TokenService tokens) : EchoControllerBase(db, tokens)
{
    /// <summary>
    /// Отчёт за последние days дней (7, 30 или 90) в сравнении с предыдущим таким же периодом.
    /// tz — смещение часового пояса модератора в минутах: по нему считаются дни и часы.
    /// </summary>
    [HttpGet]
    public async Task<IActionResult> Get([FromQuery] int days = 30, [FromQuery] int tz = 0)
    {
        var (_, denied) = await RequireModeratorAsync();
        if (denied != null) return denied;

        if (!SiteStats.Periods.Contains(days)) days = 30;
        tz = DbTime.ClampOffset(tz);
        return Ok(await SiteStats.BuildAsync(Db, days, tz));
    }
}
