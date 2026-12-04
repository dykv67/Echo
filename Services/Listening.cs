using Microsoft.EntityFrameworkCore;

/// <summary>
/// Счётчики исполнителя по таблицам прослушиваний (пользователи + гости). Исполнителю засчитываются
/// прослушивания его треков (ArtistID в самой записи) и треков, где он приглашён (TrackArtists).
/// </summary>
public static class ListenStats
{
    /// <summary>Окно «слушателей в месяц».</summary>
    public const int WindowDays = 30;

    /// <summary>Окно «прослушиваний за неделю» — по нему выбирается «исполнитель недели».</summary>
    public const int WeekDays = 7;

    /// <summary>
    /// Сколько дней хранятся прослушивания и пропуски. Нужно статистике (90 дней + столько же для
    /// сравнения) и рекомендациям (полгода истории), поэтому с запасом — год.
    /// </summary>
    public const int KeepDays = 365;

    /// <summary>
    /// Прослушивания одного исполнителя ($artist) с момента $from: who — «u5» или «gXXXX». Треки, где
    /// он приглашён, присоединяются отдельно; условие l.ArtistID &lt;&gt; $artist не даёт посчитать
    /// прослушивание дважды, если исполнитель оказался и основным, и приглашённым.
    /// </summary>
    private const string ArtistListensSql = """
        SELECT 'u' || UserID AS who FROM Listens WHERE ArtistID = $artist AND ListenedAt >= $from
        UNION ALL
        SELECT 'g' || GuestID FROM GuestListens WHERE ArtistID = $artist AND ListenedAt >= $from
        UNION ALL
        SELECT 'u' || l.UserID FROM TrackArtists f JOIN Listens l ON l.TrackID = f.TrackID
        WHERE f.ArtistID = $artist AND l.ArtistID <> $artist AND l.ListenedAt >= $from
        UNION ALL
        SELECT 'g' || l.GuestID FROM TrackArtists f JOIN GuestListens l ON l.TrackID = f.TrackID
        WHERE f.ArtistID = $artist AND l.ArtistID <> $artist AND l.ListenedAt >= $from
        """;

    /// <summary>Уникальные слушатели исполнителя за последние 30 дней.</summary>
    public static Task<int> MonthlyAsync(EchoDbContext db, int artistId) =>
        CountAsync(db, artistId, WindowDays, "SELECT COUNT(DISTINCT who) FROM (" + ArtistListensSql + ")");

    /// <summary>Прослушивания треков исполнителя за 7 дней.</summary>
    public static Task<int> WeeklyPlaysAsync(EchoDbContext db, int artistId) =>
        CountAsync(db, artistId, WeekDays, "SELECT COUNT(*) FROM (" + ArtistListensSql + ")");

    /// <summary>
    /// Слушатели за 30 дней и прослушивания за 7 дней сразу у всех исполнителей — одним запросом,
    /// а не двумя на каждого: список исполнителей запрашивает каждый посетитель при загрузке страницы.
    /// </summary>
    public static async Task<Dictionary<int, (int Monthly, int Weekly)>> ForAllArtistsAsync(EchoDbContext db)
    {
        var now = DateTime.UtcNow;
        var args = new Dictionary<string, object>
        {
            ["$month"] = DbTime.Stamp(now.AddDays(-WindowDays)),
            ["$week"] = DbTime.Stamp(now.AddDays(-WeekDays))
        };
        return await RawSql.UseAsync(db, args, async q =>
        {
            // L — прослушивания за месяц; A — они же «по исполнителям»: основному и каждому приглашённому
            var rows = await q.RowsAsync("""
                WITH L AS (
                    SELECT ArtistID, TrackID, 'u' || UserID AS who, ListenedAt FROM Listens WHERE ListenedAt >= $month
                    UNION ALL
                    SELECT ArtistID, TrackID, 'g' || GuestID, ListenedAt FROM GuestListens WHERE ListenedAt >= $month),
                A AS (
                    SELECT ArtistID, who, ListenedAt FROM L
                    UNION ALL
                    SELECT f.ArtistID, l.who, l.ListenedAt FROM L l JOIN TrackArtists f ON f.TrackID = l.TrackID
                    WHERE f.ArtistID IS NOT NULL AND f.ArtistID <> l.ArtistID)
                SELECT ArtistID, COUNT(DISTINCT who), COUNT(CASE WHEN ListenedAt >= $week THEN 1 END)
                FROM A GROUP BY ArtistID
                """, r => (Id: (int)RawSql.Long(r, 0), Monthly: (int)RawSql.Long(r, 1), Weekly: (int)RawSql.Long(r, 2)));
            return rows.ToDictionary(x => x.Id, x => (x.Monthly, x.Weekly));
        });
    }

    /// <summary>Одно число по прослушиваниям исполнителя за последние days дней (sql — над ArtistListensSql).</summary>
    private static async Task<int> CountAsync(EchoDbContext db, int artistId, int days, string sql)
    {
        var args = new Dictionary<string, object>
        {
            ["$artist"] = artistId,
            ["$from"] = DbTime.Stamp(DateTime.UtcNow.AddDays(-days))
        };
        var rows = await RawSql.UseAsync(db, args, q => q.RowsAsync(sql, r => (int)RawSql.Long(r, 0)));
        return rows.Count > 0 ? rows[0] : 0;
    }
}

/// <summary>
/// Защита от накрутки. Прослушивание засчитывается, только если оно физически возможно:
/// с выдачи билета прошла заметная часть трека, а за последние 10 минут один слушатель
/// (и один IP-адрес) не «наслушал» больше, чем успел бы за это время.
/// </summary>
public static class ListenGuard
{
    /// <summary>
    /// Доля длительности, которая должна пройти между билетом и прослушиванием. Клиент ждёт 67%,
    /// сервер мягче — длительность в базе бывает неточной.
    /// </summary>
    public const double MinShare = 0.5;

    public const int WindowSeconds = 600;

    /// <summary>Не больше двух минут музыки за минуту на человека: запас на две открытые вкладки.</summary>
    public const double PersonFactor = 2.0;

    /// <summary>Трек без известной длительности считаем 30-секундным.</summary>
    public static double Effective(int duration) => duration > 0 ? duration : 30;

    public static Task<double> SecondsByUserAsync(EchoDbContext db, int userId, string cutoff) =>
        db.Database
            .SqlQuery<double>($"""
                SELECT COALESCE(SUM(CASE WHEN t.Duration > 0 THEN t.Duration ELSE 30 END), 0) * 1.0 AS Value
                FROM Listens l JOIN Tracks t ON t.TrackID = l.TrackID
                WHERE l.UserID = {userId} AND l.ListenedAt >= {cutoff}
                """)
            .FirstAsync();

    public static Task<double> SecondsByGuestAsync(EchoDbContext db, string guestId, string cutoff) =>
        db.Database
            .SqlQuery<double>($"""
                SELECT COALESCE(SUM(CASE WHEN t.Duration > 0 THEN t.Duration ELSE 30 END), 0) * 1.0 AS Value
                FROM GuestListens l JOIN Tracks t ON t.TrackID = l.TrackID
                WHERE l.GuestID = {guestId} AND l.ListenedAt >= {cutoff}
                """)
            .FirstAsync();

    /// <summary>Сумма по пользователям и гостям с одного адреса — одним запросом по обеим таблицам.</summary>
    public static Task<double> SecondsByIpAsync(EchoDbContext db, string ip, string cutoff) =>
        db.Database
            .SqlQuery<double>($"""
                SELECT COALESCE(SUM(CASE WHEN t.Duration > 0 THEN t.Duration ELSE 30 END), 0) * 1.0 AS Value
                FROM (SELECT TrackID FROM Listens WHERE IP = {ip} AND ListenedAt >= {cutoff}
                      UNION ALL
                      SELECT TrackID FROM GuestListens WHERE IP = {ip} AND ListenedAt >= {cutoff}) l
                JOIN Tracks t ON t.TrackID = l.TrackID
                """)
            .FirstAsync();
}

/// <summary>
/// Кто слушает: аккаунт или гость. Identity — ключ билетов и пропусков ("u:5", "g:…"),
/// Who — ключ человека в выборках по прослушиваниям ("u5", "g…").
/// </summary>
public sealed record ListenerId(User? User, string? GuestId)
{
    public string Identity => User != null ? "u:" + User.UserID : "g:" + GuestId;

    public string Who => User != null ? "u" + User.UserID : "g" + GuestId;
}

/// <summary>Гость и аккаунт: один браузер — один человек.</summary>
public static class GuestIdentity
{
    /// <summary>
    /// Слушатель запроса: вошедший пользователь, иначе гость по X-Guest-Id (или аккаунт, к которому
    /// этот гость уже привязан). null — не удалось определить ни того, ни другого.
    /// </summary>
    public static async Task<ListenerId?> ResolveAsync(EchoDbContext db, User? me, HttpRequest request)
    {
        if (me != null) return new ListenerId(me, null);

        var guestId = FromRequest(request);
        if (!IsValid(guestId)) return null;

        var linkedId = await LinkedUserAsync(db, guestId);
        if (linkedId != null && await db.Users.FirstOrDefaultAsync(u => u.UserID == linkedId.Value) is { } linked)
            return new ListenerId(linked, null);

        return new ListenerId(null, guestId);
    }

    public static string FromRequest(HttpRequest request) => request.Headers["X-Guest-Id"].ToString().Trim();

    /// <summary>16–64 символа: латиница, цифры и дефис (формат UUID).</summary>
    public static bool IsValid(string value) =>
        value.Length is >= 16 and <= 64 && value.All(c => char.IsAsciiLetterOrDigit(c) || c == '-');

    public static async Task<int?> LinkedUserAsync(EchoDbContext db, string guestId)
    {
        var link = await db.GuestLinks.AsNoTracking().FirstOrDefaultAsync(g => g.GuestID == guestId);
        return link?.UserID;
    }

    /// <summary>
    /// Закрепляет гостя за аккаунтом при входе или регистрации и переносит его прошлые прослушивания.
    /// Уже привязанного гостя не трогаем — ни к этому, ни к другому аккаунту.
    /// </summary>
    public static async Task LinkAsync(EchoDbContext db, string guestId, int userId)
    {
        if (!IsValid(guestId)) return;
        if (await db.GuestLinks.AnyAsync(g => g.GuestID == guestId)) return;

        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO Listens (UserID, TrackID, ArtistID, ListenedAt, IP)
            SELECT {userId}, TrackID, ArtistID, ListenedAt, IP FROM GuestListens WHERE GuestID = {guestId}
            """);
        await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM GuestListens WHERE GuestID = {guestId}");
        await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE Skips SET Identity = {"u:" + userId} WHERE Identity = {"g:" + guestId}");

        db.GuestLinks.Add(new GuestLink { GuestID = guestId, UserID = userId });
        await db.SaveChangesAsync();
    }
}
