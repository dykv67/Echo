using Microsoft.EntityFrameworkCore;

/// <summary>
/// Досоздаёт колонки, таблицы и индексы, появившиеся после первой версии базы.
/// Идемпотентно: вызывается на каждом старте и ничего не меняет, если схема уже актуальна.
/// </summary>
public static class DatabaseSchema
{
    public static void Ensure(EchoDbContext db)
    {
        // Счётчик прослушиваний и модерация
        AddColumnIfMissing(db, "Tracks", "PlayCount", "INTEGER NOT NULL DEFAULT 0");
        AddColumnIfMissing(db, "Tracks", "Position", "INTEGER NOT NULL DEFAULT 0");
        AddColumnIfMissing(db, "Albums", "CustomColor", "TEXT");
        AddColumnIfMissing(db, "Users", "SessionKey", "TEXT");
        AddColumnIfMissing(db, "Users", "HistoryClearedAt", "TEXT");
        AddColumnIfMissing(db, "Users", "BannedAt", "TEXT");
        AddColumnIfMissing(db, "Playlists", "HideReason", "TEXT");
        AddColumnIfMissing(db, "Playlists", "HiddenAt", "TEXT");
        AddColumnIfMissing(db, "Playlists", "HideSeen", "INTEGER NOT NULL DEFAULT 0");
        AddColumnIfMissing(db, "Playlists", "UnblockRequest", "TEXT");
        AddColumnIfMissing(db, "Playlists", "UnblockRequestAt", "TEXT");
        AddColumnIfMissing(db, "Playlists", "AppealReply", "TEXT");

        // Прослушивания пользователей и гостей
        Execute(db, """
            CREATE TABLE IF NOT EXISTS Listens (
                ListenID   INTEGER PRIMARY KEY AUTOINCREMENT,
                UserID     INTEGER NOT NULL,
                TrackID    INTEGER NOT NULL,
                ArtistID   INTEGER NOT NULL,
                ListenedAt TEXT NOT NULL DEFAULT (datetime('now')),
                FOREIGN KEY (UserID) REFERENCES Users(UserID) ON DELETE CASCADE,
                FOREIGN KEY (TrackID) REFERENCES Tracks(TrackID) ON DELETE CASCADE)
            """);
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_Listens_Artist_Time ON Listens (ArtistID, ListenedAt)");
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_Listens_User_Track ON Listens (UserID, TrackID, ListenedAt)");

        Execute(db, """
            CREATE TABLE IF NOT EXISTS GuestListens (
                GuestListenID INTEGER PRIMARY KEY AUTOINCREMENT,
                GuestID       TEXT NOT NULL,
                TrackID       INTEGER NOT NULL,
                ArtistID      INTEGER NOT NULL,
                ListenedAt    TEXT NOT NULL DEFAULT (datetime('now')),
                FOREIGN KEY (TrackID) REFERENCES Tracks(TrackID) ON DELETE CASCADE)
            """);
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_GuestListens_Artist_Time ON GuestListens (ArtistID, ListenedAt)");
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_GuestListens_Guest_Track ON GuestListens (GuestID, TrackID, ListenedAt)");

        // Лайки плейлистов, альбомов и исполнителей
        CreateLikesTable(db, "PlaylistLikes", "PlaylistID", "Playlists");
        CreateLikesTable(db, "AlbumLikes", "AlbumID", "Albums");
        CreateLikesTable(db, "ArtistLikes", "ArtistID", "Artists");

        // «Не рекомендовать»: та же форма, что у лайков
        CreateLikesTable(db, "TrackDislikes", "TrackID", "Tracks");
        CreateLikesTable(db, "ArtistDislikes", "ArtistID", "Artists");

        // Защита от накрутки: IP слушателя, привязка гостя к аккаунту, билеты на прослушивание
        AddColumnIfMissing(db, "Listens", "IP", "TEXT");
        AddColumnIfMissing(db, "GuestListens", "IP", "TEXT");
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_Listens_IP_Time ON Listens (IP, ListenedAt)");
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_GuestListens_IP_Time ON GuestListens (IP, ListenedAt)");

        // Пропуски треков — отрицательный сигнал для рекомендаций
        Execute(db, """
            CREATE TABLE IF NOT EXISTS Skips (
                SkipID    INTEGER PRIMARY KEY AUTOINCREMENT,
                Identity  TEXT NOT NULL,
                TrackID   INTEGER NOT NULL,
                ArtistID  INTEGER NOT NULL,
                Seconds   INTEGER NOT NULL DEFAULT 0,
                SkippedAt TEXT NOT NULL DEFAULT (datetime('now')))
            """);
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_Skips_Identity_Time ON Skips (Identity, SkippedAt)");

        // Отчёты по периодам (статистика модератора): выборка прослушиваний по времени
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_Listens_Time ON Listens (ListenedAt)");
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_GuestListens_Time ON GuestListens (ListenedAt)");

        Execute(db, """
            CREATE TABLE IF NOT EXISTS GuestLinks (
                GuestID  TEXT PRIMARY KEY,
                UserID   INTEGER NOT NULL,
                LinkedAt TEXT NOT NULL DEFAULT (datetime('now')),
                FOREIGN KEY (UserID) REFERENCES Users(UserID) ON DELETE CASCADE)
            """);
        Execute(db, """
            CREATE TABLE IF NOT EXISTS PlayTickets (
                TicketID TEXT PRIMARY KEY,
                Identity TEXT NOT NULL,
                TrackID  INTEGER NOT NULL,
                IssuedAt TEXT NOT NULL DEFAULT (datetime('now')))
            """);
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_PlayTickets_Identity ON PlayTickets (Identity, IssuedAt)");

        // Трек дня: история выборов по датам, разбитая на круги без повторов
        Execute(db, """
            CREATE TABLE IF NOT EXISTS DailyTracks (
                Day     TEXT PRIMARY KEY,
                TrackID INTEGER NOT NULL,
                Round   INTEGER NOT NULL DEFAULT 0)
            """);
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_DailyTracks_Round ON DailyTracks (Round)");

        // Коды подтверждения почты: регистрация и восстановление пароля
        Execute(db, """
            CREATE TABLE IF NOT EXISTS EmailCodes (
                EmailCodeID     INTEGER PRIMARY KEY AUTOINCREMENT,
                Email           TEXT NOT NULL,
                Purpose         TEXT NOT NULL,
                CodeHash        TEXT NOT NULL,
                ExpiresAt       TEXT NOT NULL,
                Attempts        INTEGER NOT NULL DEFAULT 0,
                SentAt          TEXT NOT NULL,
                SendCount       INTEGER NOT NULL DEFAULT 0,
                SendWindowStart TEXT NOT NULL,
                Username        TEXT,
                DisplayEmail    TEXT,
                PasswordHash    TEXT)
            """);
        Execute(db, "CREATE UNIQUE INDEX IF NOT EXISTS IX_EmailCodes_Email_Purpose ON EmailCodes (Email, Purpose)");

        // Обратная связь: идеи, сообщения о проблемах и запросы на добавление музыки для модераторов
        Execute(db, """
            CREATE TABLE IF NOT EXISTS Feedback (
                FeedbackID INTEGER PRIMARY KEY AUTOINCREMENT,
                UserID     INTEGER NOT NULL,
                Kind       TEXT NOT NULL,
                Text       TEXT NOT NULL,
                CreatedAt  TEXT NOT NULL,
                ResolvedAt TEXT,
                ResolvedBy INTEGER,
                FOREIGN KEY (UserID) REFERENCES Users(UserID) ON DELETE CASCADE)
            """);
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_Feedback_User_Time ON Feedback (UserID, CreatedAt)");
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_Feedback_Resolved ON Feedback (ResolvedAt, CreatedAt)");

        // Обращения «код не пришёл» от людей без входа (CodeReport): вместо пользователя — адрес почты
        Execute(db, """
            CREATE TABLE IF NOT EXISTS CodeReports (
                CodeReportID INTEGER PRIMARY KEY AUTOINCREMENT,
                Email        TEXT NOT NULL,
                Purpose      TEXT NOT NULL,
                Text         TEXT NOT NULL DEFAULT '',
                CreatedAt    TEXT NOT NULL,
                ResolvedAt   TEXT,
                ResolvedBy   INTEGER)
            """);
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_CodeReports_Email_Time ON CodeReports (Email, CreatedAt)");
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_CodeReports_Resolved ON CodeReports (ResolvedAt, CreatedAt)");

        // Токены, с которыми вышли из аккаунта (см. TokenRevocation)
        Execute(db, """
            CREATE TABLE IF NOT EXISTS RevokedTokens (
                TokenHash TEXT PRIMARY KEY,
                ExpiresAt TEXT NOT NULL)
            """);
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_RevokedTokens_Expires ON RevokedTokens (ExpiresAt)");

        // Приглашённые исполнители треков (feat.); ArtistID пуст, пока такого исполнителя нет в каталоге
        Execute(db, """
            CREATE TABLE IF NOT EXISTS TrackArtists (
                TrackID  INTEGER NOT NULL,
                Position INTEGER NOT NULL,
                ArtistID INTEGER,
                Name     TEXT NOT NULL,
                PRIMARY KEY (TrackID, Position),
                FOREIGN KEY (TrackID) REFERENCES Tracks(TrackID) ON DELETE CASCADE,
                FOREIGN KEY (ArtistID) REFERENCES Artists(ArtistID) ON DELETE SET NULL)
            """);
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_TrackArtists_Artist ON TrackArtists (ArtistID)");
        // Прослушивания по треку: статистика приглашённых (ListenStats) и удаление треков (CatalogCleanup)
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_Listens_Track ON Listens (TrackID)");
        Execute(db, "CREATE INDEX IF NOT EXISTS IX_GuestListens_Track ON GuestListens (TrackID)");

        // «(feat. …)» в названиях треков из прошлых версий — в приглашённых, а каждый приглашённый — исполнитель каталога
        TrackFeats.MoveFromTitles(db);
        TrackFeats.CreateMissingArtists(db);

        // Безопасность: открытые пароли первых версий сайта — в хеши
        HashLegacyPasswords(db);
    }

    /// <summary>
    /// Журнал WAL: чтение не ждёт записи, а запись — чтения. Без него при нескольких одновременных
    /// посетителях SQLite отвечает «database is locked». Режим сохраняется в самом файле базы.
    /// Рядом с базой появятся music_app.db-wal и -shm — это её часть: копируйте базу при
    /// остановленном сервере (тогда журнал уже слит в основной файл).
    /// </summary>
    public static void UseWriteAheadLog(EchoDbContext db) => Execute(db, "PRAGMA journal_mode=WAL");

    /// <summary>
    /// Первые версии сайта хранили пароль как есть. Переводим такие записи в хеш PasswordHasher:
    /// у пользователя пароль прежний, но из базы его больше не прочитать. Пустой пароль заменяется
    /// хешем случайного — в такой аккаунт можно войти только через «Забыли пароль?».
    /// </summary>
    private static void HashLegacyPasswords(EchoDbContext db)
    {
        // GLOB в SQLite, в отличие от LIKE, учитывает регистр — как и сам префикс хеша
        var legacy = db.Users
            .Where(u => u.PasswordHash == null || !EF.Functions.Glob(u.PasswordHash, "AQAAAA*"))
            .ToList()
            .Where(u => !PasswordService.IsHashed(u.PasswordHash))
            .ToList();
        if (legacy.Count == 0) return;

        foreach (var user in legacy)
            user.PasswordHash = string.IsNullOrEmpty(user.PasswordHash)
                ? PasswordService.Unusable()
                : PasswordService.Hash(user, user.PasswordHash);
        db.SaveChanges();
        Console.WriteLine($"[Echo] Пароли без хеша переведены в хеши: {legacy.Count}");
    }

    // Имена таблиц и колонок ниже — только константы из этого файла, не пользовательский ввод
#pragma warning disable EF1002, EF1003

    private static void CreateLikesTable(EchoDbContext db, string table, string key, string target) =>
        Execute(db, $"""
            CREATE TABLE IF NOT EXISTS {table} (
                UserID  INTEGER NOT NULL,
                {key}   INTEGER NOT NULL,
                AddedAt TEXT NOT NULL DEFAULT (datetime('now')),
                PRIMARY KEY (UserID, {key}),
                FOREIGN KEY (UserID) REFERENCES Users(UserID) ON DELETE CASCADE,
                FOREIGN KEY ({key}) REFERENCES {target}({key}) ON DELETE CASCADE)
            """);

    private static void AddColumnIfMissing(EchoDbContext db, string table, string column, string definition)
    {
        var exists = db.Database
            .SqlQueryRaw<int>($"SELECT COUNT(*) AS Value FROM pragma_table_info('{table}') WHERE name = '{column}'")
            .AsEnumerable()
            .FirstOrDefault() > 0;
        if (!exists)
            Execute(db, $"ALTER TABLE {table} ADD COLUMN {column} {definition}");
    }

    private static void Execute(EchoDbContext db, string sql) => db.Database.ExecuteSqlRaw(sql);

#pragma warning restore EF1002, EF1003
}
