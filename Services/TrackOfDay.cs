using System.Globalization;
using Microsoft.EntityFrameworkCore;

/// <summary>
/// «Трек дня» — один на всех в пределах даты. Выбирается случайно среди треков с аудио, которые
/// ещё не были треком дня в текущем круге; когда пройдены все — начинается новый круг и повторы
/// снова разрешены. Выбор записывается в DailyTracks, поэтому весь день трек не меняется.
/// </summary>
public static class TrackOfDay
{
    private const string DayFormat = "yyyy-MM-dd";

    /// <summary>
    /// Местная дата пользователя, если она правдоподобна (UTC ± 1 день — все часовые пояса),
    /// иначе сегодняшняя по UTC. Так нельзя заранее «нагенерировать» треки на будущие даты.
    /// </summary>
    public static string NormalizeDay(string? day)
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        return DateOnly.TryParseExact(day, DayFormat, CultureInfo.InvariantCulture, DateTimeStyles.None, out var date)
               && Math.Abs(date.DayNumber - today.DayNumber) <= 1
            ? date.ToString(DayFormat, CultureInfo.InvariantCulture)
            : today.ToString(DayFormat, CultureInfo.InvariantCulture);
    }

    /// <summary>Трек дня для даты day (yyyy-MM-dd); null — в каталоге нет ни одного трека с аудио.</summary>
    public static async Task<int?> GetAsync(EchoDbContext db, string day)
    {
        var playable = await db.Tracks.AsNoTracking()
            .Where(t => t.AudioUrl != null && t.AudioUrl != "")
            .Select(t => t.TrackID)
            .ToListAsync();
        if (playable.Count == 0) return null;

        // Уже выбран — отдаём тот же. Перевыбираем, только если трек с тех пор удалили или он остался без аудио.
        var saved = await db.DailyTracks.FindAsync(day);
        if (saved != null && playable.Contains(saved.TrackID)) return saved.TrackID;

        var history = db.DailyTracks.AsNoTracking().Where(d => d.Day != day);
        var round = await history.MaxAsync(d => (int?)d.Round) ?? 0;
        var used = await history.Where(d => d.Round == round).Select(d => d.TrackID).ToListAsync();

        var candidates = playable.Except(used).ToList();
        if (candidates.Count == 0)
        {
            // Все треки уже были — новый круг. Исключаем только последний, чтобы он не выпал два дня подряд.
            round++;
            var last = await history.OrderByDescending(d => d.Day).Select(d => (int?)d.TrackID).FirstOrDefaultAsync();
            candidates = playable.Count > 1 ? playable.Where(id => id != last).ToList() : playable;
        }

        var pick = candidates[Random.Shared.Next(candidates.Count)];
        if (saved == null)
            db.DailyTracks.Add(new DailyTrack { Day = day, TrackID = pick, Round = round });
        else
        {
            saved.TrackID = pick;
            saved.Round = round;
        }

        try
        {
            await db.SaveChangesAsync();
            return pick;
        }
        catch (DbUpdateException)
        {
            // Параллельный запрос успел выбрать трек на эту дату раньше — берём его выбор
            db.ChangeTracker.Clear();
            var winner = await db.DailyTracks.AsNoTracking().FirstOrDefaultAsync(d => d.Day == day);
            return winner?.TrackID ?? pick;
        }
    }
}
