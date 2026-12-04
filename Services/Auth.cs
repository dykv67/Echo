using System.Collections.Concurrent;
using System.Globalization;
using System.Net.Mail;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

/// <summary>Роли, блокировки и текущий пользователь запроса.</summary>
public static class ApiAuth
{
    public static bool IsModerator(User user) => user.Role is "Moderator" or "Admin";

    /// <summary>
    /// Пароль учётной записи модератора, опубликованный в ранних версиях README. На рабочем сервере
    /// вход с ним запрещён (AuthController.Login) — иначе модератором стал бы любой, кто читал README.
    /// </summary>
    public const string PublishedDefaultPassword = "moderator123";

    /// <summary>Текст для заблокированного пользователя (срок и причина) или null, если блокировки нет или она истекла.</summary>
    public static string? BanMessage(User user)
    {
        if (string.IsNullOrWhiteSpace(user.BannedUntil)) return null;
        if (!DbTime.TryParse(user.BannedUntil, out var until) || until <= DateTime.UtcNow) return null;

        var term = until.Year >= 9000
            ? "навсегда"
            : "до " + until.ToString("dd.MM.yyyy HH:mm", CultureInfo.InvariantCulture) + " (UTC)";
        var reason = string.IsNullOrWhiteSpace(user.BanReason) ? "" : " Причина: " + user.BanReason + ".";
        return "Аккаунт заблокирован " + term + "." + reason;
    }

    /// <summary>
    /// Тело ответа 403 для заблокированного: текст (BanMessage) и подробности для окна на сайте —
    /// причина, время блокировки и срок в формате базы (UTC; бессрочная — 9999-12-31).
    /// null — блокировки нет или она истекла.
    /// </summary>
    public static object? BanBody(User user) => BanMessage(user) is { } message
        ? new { message, ban = new { reason = user.BanReason ?? "", bannedAt = user.BannedAt, bannedUntil = user.BannedUntil } }
        : null;

    /// <summary>
    /// Повторный ввод пароля перед необратимыми действиями модератора. Возвращает текст ошибки или null.
    /// Неверные попытки считаются: украденную сессию модератора нельзя превратить в перебор его пароля.
    /// </summary>
    public static string? CheckModPassword(User moderator, string? password)
    {
        if (string.IsNullOrEmpty(password)) return "Введите пароль модератора";
        return AuthThrottle.CheckOwnPassword(moderator, password) switch
        {
            OwnPasswordCheck.Ok => null,
            OwnPasswordCheck.Locked => AuthThrottle.WaitMessage(AuthThrottle.OwnPassword.RetryAfter(AuthThrottle.OwnKey(moderator)) ?? TimeSpan.Zero),
            _ => "Неверный пароль модератора"
        };
    }

    /// <summary>
    /// Пользователь по токену. Не принимается токен, выданный до смены пароля (TokenService.Matches),
    /// и токен, с которым уже вышли из аккаунта (TokenRevocation).
    /// </summary>
    public static async Task<User?> CurrentUserAsync(EchoDbContext db, TokenService tokens, HttpRequest request)
    {
        var claims = tokens.Read(request);
        if (claims == null) return null;

        var user = await db.Users.FirstOrDefaultAsync(u => u.UserID == claims.UserId);
        if (user == null || !tokens.Matches(user, claims)) return null;
        return await TokenRevocation.IsRevokedAsync(db, claims) ? null : user;
    }
}

/// <summary>Требования к паролю — одни для регистрации, сброса и смены в профиле.</summary>
public static class PasswordRules
{
    public const int MinLength = 8;

    /// <summary>Верхний предел: хеширование заведомо длинной строки — лишняя нагрузка, а не защита.</summary>
    public const int MaxLength = 128;

    public static string? Error(string? password, string subject = "Пароль")
    {
        var length = (password ?? "").Length;
        if (length < MinLength) return $"{subject} должен быть не короче {MinLength} символов";
        if (length > MaxLength) return $"{subject} должен быть не длиннее {MaxLength} символов";
        return null;
    }
}

/// <summary>
/// Пароли хранятся хешем PasswordHasher (PBKDF2, соль у каждого своя). Открытые пароли первых
/// версий сайта переводятся в хеши при запуске сервера (DatabaseSchema.HashLegacyPasswords),
/// поэтому здесь сравнения с открытым текстом нет вовсе.
/// </summary>
public static class PasswordService
{
    private static readonly PasswordHasher<User> Hasher = new();

    /// <summary>Хеш случайного пароля: проверка «несуществующего» аккаунта занимает столько же времени, сколько настоящего.</summary>
    private static readonly Lazy<string> DummyHash = new(() => Hasher.HashPassword(new User(), Convert.ToBase64String(RandomNumberGenerator.GetBytes(24))));

    public static string Hash(User user, string password) => Hasher.HashPassword(user, password);

    /// <summary>Хеш, по которому войти невозможно: пароль никто не знает.</summary>
    public static string Unusable() => Hasher.HashPassword(new User(), Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));

    // Все хеши PasswordHasher v3 начинаются с этого префикса (base64 от маркера формата).
    public static bool IsHashed(string? stored) =>
        !string.IsNullOrEmpty(stored) && stored.StartsWith("AQAAAA", StringComparison.Ordinal);

    public static PasswordVerificationResult Check(User user, string provided)
    {
        if (provided.Length > PasswordRules.MaxLength || !IsHashed(user.PasswordHash))
            return PasswordVerificationResult.Failed;
        return Hasher.VerifyHashedPassword(user, user.PasswordHash, provided);
    }

    public static bool Verify(User user, string provided) => Check(user, provided) != PasswordVerificationResult.Failed;

    /// <summary>Пустая проверка того же веса, что и настоящая, — по времени ответа не понять, есть ли аккаунт.</summary>
    public static void SpendVerifyTime(string provided) =>
        Hasher.VerifyHashedPassword(new User(), DummyHash.Value, provided.Length > PasswordRules.MaxLength ? "" : provided);
}

/// <summary>Проверка почты и имени пользователя — одна для регистрации и профиля.</summary>
public static class AccountRules
{
    public const int MaxEmailLength = 120;

    /// <summary>Один настоящий адрес вида имя@домен.зона — без пробелов, списков и «отображаемого имени».</summary>
    public static bool IsValidEmail(string email) =>
        email.Length <= MaxEmailLength
        && !email.Any(char.IsWhiteSpace)
        && MailAddress.TryCreate(email, out var address)
        && address.Address == email
        && address.Host.Contains('.');

    /// <summary>
    /// 2–30 символов после обрезки пробелов, без управляющих и невидимых символов: иначе можно
    /// завести имя, неотличимое на экране от чужого (например, «moderator» с символом нулевой ширины).
    /// </summary>
    public static string? UsernameError(string username)
    {
        if (username.Length is < 2 or > 30) return "Имя пользователя должно быть от 2 до 30 символов";
        if (username.Any(c => char.IsControl(c) || CharUnicodeInfo.GetUnicodeCategory(c) == UnicodeCategory.Format))
            return "Имя пользователя содержит недопустимые символы";
        return null;
    }

    /// <summary>
    /// Занято ли имя другим аккаунтом (без учёта регистра). Сравниваем в памяти: lower() в SQLite
    /// понимает только латиницу, а имена бывают русскими. exceptUserId — свой аккаунт при переименовании.
    /// </summary>
    public static async Task<bool> IsUsernameTakenAsync(EchoDbContext db, string username, int exceptUserId = 0)
    {
        var names = await db.Users.AsNoTracking()
            .Where(u => u.UserID != exceptUserId)
            .Select(u => u.Username)
            .ToListAsync();
        return names.Any(n => string.Equals(n, username, StringComparison.OrdinalIgnoreCase));
    }
}

public enum OwnPasswordCheck { Ok, Wrong, Locked }

/// <summary>
/// Ограничение перебора паролей. Считает неудачи в памяти процесса (после перезапуска счётчики
/// обнуляются — это нормально: окно всё равно 15 минут).
///   • вход: 5 неудач с одного адреса на один аккаунт и 30 неудач с одного адреса на любые аккаунты
///     за 15 минут. Общего замка «на аккаунт со всех адресов» нет намеренно: иначе любой, кто знает
///     чужую почту, мог бы нарочно ошибаться и не пускать владельца в его же аккаунт;
///   • свой пароль при входе в аккаунт (текущий пароль в профиле, пароль модератора): 5 неудач за 15 минут.
/// Общий предел частоты запросов к API — отдельно, в Security (rate limiting).
/// </summary>
public static class AuthThrottle
{
    private static readonly TimeSpan Window = TimeSpan.FromMinutes(15);

    public static readonly AttemptLimiter LoginFromAddress = new(5, Window);
    public static readonly AttemptLimiter LoginFromIp = new(30, Window);
    public static readonly AttemptLimiter OwnPassword = new(5, Window);

    public static string LoginKey(string email, string ip) => email + "|" + ip;

    public static string OwnKey(User user) => "u" + user.UserID;

    public static string WaitMessage(TimeSpan wait) =>
        $"Слишком много неудачных попыток. Попробуйте через {Math.Max(1, (int)Math.Ceiling(wait.TotalMinutes))} мин";

    /// <summary>Проверка пароля уже вошедшего пользователя с учётом лимита неудач.</summary>
    public static OwnPasswordCheck CheckOwnPassword(User user, string password)
    {
        var key = OwnKey(user);
        if (OwnPassword.RetryAfter(key) != null) return OwnPasswordCheck.Locked;
        if (PasswordService.Verify(user, password))
        {
            OwnPassword.Reset(key);
            return OwnPasswordCheck.Ok;
        }
        OwnPassword.Fail(key);
        return OwnPasswordCheck.Wrong;
    }
}

/// <summary>
/// Счётчик неудачных попыток по ключу с фиксированным окном: после maxFailures неудач ключ
/// заблокирован до конца окна, отсчитанного от первой неудачи.
/// </summary>
public sealed class AttemptLimiter(int maxFailures, TimeSpan window)
{
    /// <summary>Выше этого числа ключей устаревшие записи вычищаются — память не растёт от перебора адресов.</summary>
    private const int PruneThreshold = 50_000;

    private readonly ConcurrentDictionary<string, Entry> _entries = new();

    private sealed class Entry
    {
        public DateTime WindowStart;
        public int Failures;
    }

    /// <summary>Сколько ещё ждать, если неудачи по ключу исчерпаны; иначе null.</summary>
    public TimeSpan? RetryAfter(string key)
    {
        if (!_entries.TryGetValue(key, out var entry)) return null;
        lock (entry)
        {
            var left = entry.WindowStart + window - DateTime.UtcNow;
            if (left <= TimeSpan.Zero) return null;
            return entry.Failures >= maxFailures ? left : null;
        }
    }

    public void Fail(string key)
    {
        var now = DateTime.UtcNow;
        var entry = _entries.GetOrAdd(key, _ => new Entry { WindowStart = now });
        lock (entry)
        {
            if (now - entry.WindowStart >= window)
            {
                entry.WindowStart = now;
                entry.Failures = 0;
            }
            entry.Failures++;
        }

        if (_entries.Count > PruneThreshold) Prune(now);
    }

    public void Reset(string key) => _entries.TryRemove(key, out _);

    private void Prune(DateTime now)
    {
        foreach (var (key, entry) in _entries)
            if (now - entry.WindowStart >= window)
                _entries.TryRemove(key, out _);
    }
}
