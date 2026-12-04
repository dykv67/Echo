using System.Data.Common;
using System.Globalization;
using Microsoft.EntityFrameworkCore;

/// <summary>
/// Статистика сайта для панели модератора (вкладка «Статистика»).
///
/// Что считается (за выбранный период и для сравнения — за такой же период до него):
///   • прослушивания и время прослушивания — засчитанные прослушивания пользователей и гостей;
///   • слушатели — уникальные люди (аккаунт или браузер гостя), среднее число слушателей в день
///     и регулярность: среднее дневных слушателей / все слушатели периода (аналог DAU/MAU);
///   • новые пользователи и активация — доля новичков, которые хоть что-то дослушали;
///   • активность — лайки (треки, альбомы, исполнители, плейлисты) и новые плейлисты;
///   • по дням, по дням недели и часам, топы треков, исполнителей и жанров;
///   • состояние сайта на сейчас: каталог, пользователи, плейлисты, очереди модерации.
///
/// Даты в базе — UTC. Клиент передаёт смещение своего часового пояса, и группировка по дням
/// и часам идёт уже в местном времени модератора.
/// </summary>
public static class SiteStats
{
    public static readonly int[] Periods = [7, 30, 90];

    private const int TopSize = 5;
    private const int GenreSlices = 6;

    /// <summary>
    /// Все засчитанные прослушивания с начала сравнительного периода: who — «u5» или «gXXXX»
    /// (уникальный человек), t — время UTC, loc — местное время модератора.
    /// </summary>
    private const string ListensCte = """
        WITH L AS (
            SELECT 'u' || UserID AS who, TrackID, ArtistID, ListenedAt AS t, datetime(ListenedAt, $shift) AS loc
            FROM Listens WHERE ListenedAt >= $from
            UNION ALL
            SELECT 'g' || GuestID, TrackID, ArtistID, ListenedAt, datetime(ListenedAt, $shift)
            FROM GuestListens WHERE ListenedAt >= $from)
        """;

    /// <summary>Лайки всех видов одной колонкой времени.</summary>
    private const string LikesCte = """
        WITH K AS (
            SELECT AddedAt FROM Favorites UNION ALL SELECT AddedAt FROM AlbumLikes
            UNION ALL SELECT AddedAt FROM ArtistLikes UNION ALL SELECT AddedAt FROM PlaylistLikes)
        """;

    /// <param name="days">Длина периода в днях (7, 30 или 90).</param>
    /// <param name="tzMinutes">Смещение часового пояса модератора от UTC в минутах (Минск — 180).</param>
    public static async Task<object> BuildAsync(EchoDbContext db, int days, int tzMinutes)
    {
        var now = DateTime.UtcNow;
        // Период — последние N местных суток, включая сегодняшние: от местной полуночи N−1 дней назад
        var localToday = now.AddMinutes(tzMinutes).Date;
        var start = localToday.AddDays(-(days - 1)).AddMinutes(-tzMinutes);
        var prevStart = start.AddDays(-days);

        var args = new Dictionary<string, object>
        {
            ["$from"] = DbTime.Stamp(prevStart),
            ["$mid"] = DbTime.Stamp(start),
            ["$now"] = DbTime.Stamp(now),
            ["$shift"] = (tzMinutes >= 0 ? "+" : "") + tzMinutes.ToString(CultureInfo.InvariantCulture) + " minutes"
        };

        return await RawSql.UseAsync(db, args, async q =>
        {

            // --- Прослушивания: текущий период и предыдущий одним проходом
            var listen = (await q.RowsAsync(ListensCte + """
                SELECT
                    COUNT(CASE WHEN l.t >= $mid THEN 1 END),
                    COUNT(CASE WHEN l.t < $mid THEN 1 END),
                    COALESCE(SUM(CASE WHEN l.t >= $mid THEN tr.Duration END), 0),
                    COALESCE(SUM(CASE WHEN l.t < $mid THEN tr.Duration END), 0),
                    COUNT(DISTINCT CASE WHEN l.t >= $mid THEN l.who END),
                    COUNT(DISTINCT CASE WHEN l.t < $mid THEN l.who END),
                    COUNT(DISTINCT CASE WHEN l.t >= $mid AND l.who LIKE 'g%' THEN l.who END)
                FROM L l LEFT JOIN Tracks tr ON tr.TrackID = l.TrackID
                """, r => Enumerable.Range(0, 7).Select(i => Long(r, i)).ToArray()))[0];

            // --- По дням (местная дата): прослушивания, слушатели, регистрации
            var dailyListens = (await q.RowsAsync(ListensCte + """
                SELECT date(loc), COUNT(*), COUNT(DISTINCT who) FROM L WHERE t >= $mid GROUP BY 1
                """, r => (Day: r.GetString(0), Plays: Long(r, 1), Listeners: Long(r, 2))))
                .ToDictionary(x => x.Day);
            var dailyUsers = (await q.RowsAsync("""
                SELECT date(datetime(CreatedAt, $shift)), COUNT(*) FROM Users WHERE CreatedAt >= $mid GROUP BY 1
                """, r => (Day: r.GetString(0), Count: Long(r, 1))))
                .ToDictionary(x => x.Day, x => x.Count);

            var daily = Enumerable.Range(0, days).Select(i =>
            {
                var day = localToday.AddDays(i - days + 1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
                dailyListens.TryGetValue(day, out var l);
                return new { d = day, plays = l.Plays, listeners = l.Listeners, users = dailyUsers.GetValueOrDefault(day) };
            }).ToList();

            // Регулярность: в среднем за день слушает avgDaily человек из всех слушателей периода
            var avgDaily = days > 0 ? daily.Average(x => (double)x.listeners) : 0;

            // --- Когда слушают: день недели (0 — воскресенье) × час, местное время
            var heat = await q.RowsAsync(ListensCte + """
                SELECT CAST(strftime('%w', loc) AS INTEGER), CAST(strftime('%H', loc) AS INTEGER), COUNT(*)
                FROM L WHERE t >= $mid GROUP BY 1, 2
                """, r => new[] { Long(r, 0), Long(r, 1), Long(r, 2) });

            // --- Топы периода: имена клиент берёт из своего каталога по id
            var topTracks = await q.RowsAsync(ListensCte + $"""
                SELECT TrackID, COUNT(*), COUNT(DISTINCT who) FROM L WHERE t >= $mid
                GROUP BY TrackID ORDER BY 2 DESC, 3 DESC LIMIT {TopSize}
                """, r => new { id = Long(r, 0), plays = Long(r, 1), listeners = Long(r, 2) });
            // Исполнителю засчитываются и треки, где он приглашён (feat.) — как в «слушателях за месяц»
            var topArtists = await q.RowsAsync(ListensCte + $"""
                SELECT a, COUNT(*), COUNT(DISTINCT who) FROM (
                    SELECT ArtistID AS a, who FROM L WHERE t >= $mid
                    UNION ALL
                    SELECT f.ArtistID, l.who FROM L l JOIN TrackArtists f ON f.TrackID = l.TrackID
                    WHERE l.t >= $mid AND f.ArtistID IS NOT NULL AND f.ArtistID <> l.ArtistID)
                GROUP BY a ORDER BY 2 DESC, 3 DESC LIMIT {TopSize}
                """, r => new { id = Long(r, 0), plays = Long(r, 1), listeners = Long(r, 2) });
            var genres = await q.RowsAsync(ListensCte + $"""
                SELECT COALESCE(g.Name, ''), COUNT(*) FROM L l
                JOIN Tracks tr ON tr.TrackID = l.TrackID LEFT JOIN Genres g ON g.GenreID = tr.GenreID
                WHERE l.t >= $mid GROUP BY g.GenreID ORDER BY 2 DESC LIMIT {GenreSlices}
                """, r => new { name = r.GetString(0), plays = Long(r, 1) });

            // --- Пользователи и активность
            var users = (await q.RowsAsync("""
                SELECT
                    COUNT(CASE WHEN CreatedAt >= $mid THEN 1 END),
                    COUNT(CASE WHEN CreatedAt >= $from AND CreatedAt < $mid THEN 1 END),
                    COUNT(CASE WHEN CreatedAt >= $mid AND EXISTS (SELECT 1 FROM Listens l WHERE l.UserID = u.UserID) THEN 1 END),
                    COUNT(*),
                    COUNT(CASE WHEN BannedUntil > $now THEN 1 END),
                    COUNT(CASE WHEN Role IN ('Moderator', 'Admin') THEN 1 END)
                FROM Users u
                """, r => Enumerable.Range(0, 6).Select(i => Long(r, i)).ToArray()))[0];
            var likes = (await q.RowsAsync(LikesCte + """
                SELECT COUNT(CASE WHEN AddedAt >= $mid THEN 1 END), COUNT(CASE WHEN AddedAt >= $from AND AddedAt < $mid THEN 1 END) FROM K
                """, r => new[] { Long(r, 0), Long(r, 1) }))[0];
            var playlists = (await q.RowsAsync("""
                SELECT
                    COUNT(CASE WHEN CreatedAt >= $mid THEN 1 END),
                    COUNT(CASE WHEN CreatedAt >= $from AND CreatedAt < $mid THEN 1 END),
                    COUNT(*),
                    COUNT(CASE WHEN PrivacyStatus = 'Public' THEN 1 END),
                    COUNT(CASE WHEN PrivacyStatus = 'Private' THEN 1 END),
                    COUNT(CASE WHEN PrivacyStatus = 'Hidden' THEN 1 END),
                    COUNT(CASE WHEN PrivacyStatus = 'Hidden' AND UnblockRequest IS NOT NULL THEN 1 END)
                FROM Playlists
                """, r => Enumerable.Range(0, 7).Select(i => Long(r, i)).ToArray()))[0];

            // --- Каталог и обратная связь — состояние на сейчас
            var catalog = (await q.RowsAsync("""
                SELECT
                    (SELECT COUNT(*) FROM Artists),
                    (SELECT COUNT(*) FROM Albums),
                    COUNT(*),
                    COALESCE(SUM(Duration), 0),
                    COUNT(CASE WHEN AudioUrl IS NULL OR AudioUrl = '' THEN 1 END),
                    COUNT(CASE WHEN AudioUrl IS NOT NULL AND AudioUrl <> '' AND PlayCount = 0 THEN 1 END)
                FROM Tracks
                """, r => Enumerable.Range(0, 6).Select(i => Long(r, i)).ToArray()))[0];
            var feedback = (await q.RowsAsync("""
                SELECT COUNT(CASE WHEN Kind = 'idea' THEN 1 END), COUNT(CASE WHEN Kind = 'bug' THEN 1 END),
                       COUNT(CASE WHEN Kind = 'request' THEN 1 END),
                       (SELECT COUNT(*) FROM CodeReports WHERE ResolvedAt IS NULL)
                FROM Feedback WHERE ResolvedAt IS NULL
                """, r => new[] { Long(r, 0), Long(r, 1), Long(r, 2), Long(r, 3) }))[0];

            return new
            {
                days,
                from = DbTime.Stamp(start),
                kpi = new
                {
                    plays = Pair(listen[0], listen[1]),
                    seconds = Pair(listen[2], listen[3]),
                    listeners = Pair(listen[4], listen[5]),
                    guests = listen[6],
                    avgDaily = Math.Round(avgDaily, 1),
                    stickiness = listen[4] > 0 ? Math.Round(avgDaily / listen[4], 3) : 0,
                    newUsers = Pair(users[0], users[1]),
                    activated = users[2],
                    likes = Pair(likes[0], likes[1]),
                    playlists = Pair(playlists[0], playlists[1])
                },
                daily,
                heat,
                topTracks,
                topArtists,
                genres,
                totals = new
                {
                    users = users[3], banned = users[4], moderators = users[5],
                    artists = catalog[0], albums = catalog[1], tracks = catalog[2], catalogSeconds = catalog[3],
                    noAudio = catalog[4], neverPlayed = catalog[5],
                    playlists = playlists[2], publicPlaylists = playlists[3], privatePlaylists = playlists[4],
                    hiddenPlaylists = playlists[5], appeals = playlists[6],
                    ideas = feedback[0], bugs = feedback[1], requests = feedback[2], codes = feedback[3]
                }
            };
        });
    }

    private static object Pair(long current, long previous) => new { cur = current, prev = previous };

    private static long Long(DbDataReader reader, int i) => RawSql.Long(reader, i);
}
