using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

/// <summary>
/// Персональные подборки (алгоритм — в Recommender). Работает и для гостя: его узнаём по X-Guest-Id,
/// подборки строятся по его прослушиваниям и пропускам. Здесь же — продолжение очереди и радио (next).
/// </summary>
[ApiController]
[Route("api/recommendations")]
public partial class RecommendationsController(EchoDbContext db, TokenService tokens) : EchoControllerBase(db, tokens)
{
    /// <param name="day">Местная дата пользователя (yyyy-MM-dd) — подборка дня меняется в его полночь.</param>
    /// <param name="hour">Местный час (0–23).</param>
    /// <param name="tz">Смещение от UTC в минутах; если day/hour не пришли, считаем их по нему.</param>
    [HttpGet]
    [EnableRateLimiting(Security.Limits.Heavy)]   // самый тяжёлый запрос сайта
    public async Task<IActionResult> Get([FromQuery] string? day, [FromQuery] int? hour, [FromQuery] int? tz)
    {
        var who = await GuestIdentity.ResolveAsync(Db, await CurrentUserAsync(), Request);
        if (who == null)
            return BadRequest(new { message = "Не удалось определить слушателя" });

        var offset = DbTime.ClampOffset(tz);
        var localNow = DateTime.UtcNow.AddMinutes(offset);
        var dayKey = day != null && DayPattern().IsMatch(day) ? day : localNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var localHour = hour is >= 0 and <= 23 ? hour.Value : localNow.Hour;

        return Ok(await Recommender.BuildAsync(Db, who, dayKey, localHour, offset));
    }

    /// <summary>Сколько недавних треков принимается в exclude — с запасом на длинную очередь.</summary>
    private const int MaxExclude = 500;

    /// <summary>
    /// «Дальше — похожие треки»: продолжение доигравшей очереди и радио по треку или исполнителю
    /// (алгоритм — Recommender.ContinueAsync). Только чтение: сервер ничего не сохраняет.
    /// </summary>
    /// <param name="seed">ID треков-затравок через запятую, самый важный — первым (последний в очереди или трек радио).</param>
    /// <param name="artist">Исполнитель радио.</param>
    /// <param name="exclude">Недавние треки через запятую, самые свежие — первыми: их не предлагать.</param>
    /// <param name="count">Сколько треков нужно (1–30).</param>
    /// <param name="tz">Смещение часового пояса в минутах — для «часа суток» в профиле слушателя.</param>
    [HttpGet("next")]
    [EnableRateLimiting(Security.Limits.Heavy)]   // тот же расчёт профиля, что и у подборок
    public async Task<IActionResult> Next([FromQuery] string? seed, [FromQuery] int? artist, [FromQuery] string? exclude,
        [FromQuery] int count = 15, [FromQuery] int? tz = null)
    {
        var who = await GuestIdentity.ResolveAsync(Db, await CurrentUserAsync(), Request);
        if (who == null)
            return BadRequest(new { message = "Не удалось определить слушателя" });

        var seeds = ParseIds(seed, Recommender.ContinueMaxSeeds);
        if (seeds.Count == 0 && artist is not > 0)
            return BadRequest(new { message = "Не указано, на что должны быть похожи треки" });

        var offset = DbTime.ClampOffset(tz);
        var localNow = DateTime.UtcNow.AddMinutes(offset);
        var tracks = await Recommender.ContinueAsync(Db, who, seeds, artist, ParseIds(exclude, MaxExclude),
            Math.Clamp(count, 1, Recommender.ContinueMaxCount),
            localNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), localNow.Hour, offset);
        return Ok(new { tracks });
    }

    /// <summary>ID из строки "1,2,3": положительные целые без повторов, в исходном порядке, не больше max.</summary>
    private static List<int> ParseIds(string? csv, int max) =>
        (csv ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(part => int.TryParse(part, NumberStyles.None, CultureInfo.InvariantCulture, out var id) ? id : 0)
            .Where(id => id > 0)
            .Distinct()
            .Take(max)
            .ToList();

    [GeneratedRegex(@"^\d{4}-\d{2}-\d{2}$")]
    private static partial Regex DayPattern();
}
