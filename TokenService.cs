using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;

/// <summary>
/// Содержимое проверенного токена: чей он, для какой версии пароля выдан и до какого момента
/// действует. Fingerprint — SHA-256 от подписи: по нему токен отзывают при выходе (TokenRevocation),
/// не храня в базе сам токен.
/// </summary>
public sealed record TokenClaims(int UserId, string Stamp, DateTime ExpiresUtc, string Fingerprint);

/// <summary>
/// Подписанные токены сессии: base64url("{userId}.{expiresUnix}.{stamp}.{nonce}") + "." + HMAC-SHA256.
///
/// nonce — случайная часть: без неё два входа в одну секунду дали бы одинаковые токены, и выход
/// на одном устройстве отозвал бы сессию и на другом. Токены старого вида (без nonce) принимаются.
///
/// stamp — отпечаток текущего хеша пароля и ключа сессий (User.SessionKey). Сменили пароль (сами или
/// через «Забыли пароль?») или нажали «Выйти на других устройствах» — отпечаток другой, и все токены,
/// выданные раньше, перестают действовать на всех устройствах.
///
/// Ключ подписи: Auth:TokenSecret из конфигурации (переменная окружения Auth__TokenSecret или
/// secrets.json), иначе — случайный ключ в keys/token.key, который создаётся при первом запуске.
/// Ключ не должен попадать в репозиторий: кто знает ключ, может выписать токен любому пользователю.
/// </summary>
public class TokenService
{
    /// <summary>Сколько живёт сессия: потом нужно войти заново.</summary>
    public static readonly TimeSpan SessionLifetime = TimeSpan.FromDays(7);

    private const int MinSecretLength = 32;
    private const int StampLength = 16;
    private const int NonceBytes = 9;   // 12 символов base64url — совпадение практически исключено

    private readonly byte[] _key;

    public TokenService(IConfiguration config, IHostEnvironment env)
    {
        var secret = config["Auth:TokenSecret"];
        _key = !string.IsNullOrWhiteSpace(secret) && secret.Length >= MinSecretLength
            ? Encoding.UTF8.GetBytes(secret)
            : LoadOrCreateKey(Path.Combine(env.ContentRootPath, "keys", "token.key"));
    }

    /// <summary>
    /// Новый токен сессии. Выдаётся при входе и после смены пароля: прежние токены к этому
    /// моменту уже недействительны (другой отпечаток пароля), а текущему устройству нужен новый.
    /// </summary>
    public string CreateSession(User user)
    {
        var expires = DateTimeOffset.UtcNow.Add(SessionLifetime).ToUnixTimeSeconds();
        var nonce = Base64Url(RandomNumberGenerator.GetBytes(NonceBytes));
        var payload = Base64Url(Encoding.UTF8.GetBytes($"{user.UserID}.{expires}.{StampOf(user)}.{nonce}"));
        return payload + "." + Sign(payload);
    }

    /// <summary>Данные токена, если подпись верна и срок не истёк; иначе null. Отпечаток пароля сверяет <see cref="Matches"/>.</summary>
    public TokenClaims? Validate(string? token)
    {
        if (string.IsNullOrWhiteSpace(token) || token.Length > 512) return null;

        var parts = token.Split('.');
        if (parts.Length != 2) return null;

        // Сравнение за постоянное время — не даём подбирать подпись по задержке ответа
        var expected = Encoding.ASCII.GetBytes(Sign(parts[0]));
        var actual = Encoding.ASCII.GetBytes(parts[1]);
        if (!CryptographicOperations.FixedTimeEquals(expected, actual)) return null;

        try
        {
            var payload = Encoding.UTF8.GetString(FromBase64Url(parts[0])).Split('.');
            if (payload.Length is not (3 or 4)   // 3 — токены, выданные до появления nonce
                || !int.TryParse(payload[0], out var userId)
                || !long.TryParse(payload[1], out var expires)
                || DateTimeOffset.UtcNow.ToUnixTimeSeconds() > expires)
                return null;
            var fingerprint = Convert.ToHexStringLower(SHA256.HashData(Encoding.ASCII.GetBytes(parts[1])));
            return new TokenClaims(userId, payload[2], DateTimeOffset.FromUnixTimeSeconds(expires).UtcDateTime, fingerprint);
        }
        catch (FormatException)
        {
            return null;
        }
    }

    /// <summary>Данные токена из заголовка "Authorization: Bearer …" или null.</summary>
    public TokenClaims? Read(HttpRequest request)
    {
        var header = request.Headers.Authorization.ToString();
        return header.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)
            ? Validate(header[7..].Trim())
            : null;
    }

    /// <summary>UserID из заголовка или null. Без проверки отпечатка пароля — для неё нужен пользователь из базы.</summary>
    public int? GetUserId(HttpRequest request) => Read(request)?.UserId;

    /// <summary>Выдан ли токен для текущего пароля и ключа сессий пользователя.</summary>
    public bool Matches(User user, TokenClaims claims) =>
        CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(StampOf(user)), Encoding.ASCII.GetBytes(claims.Stamp));

    /// <summary>
    /// Короткий отпечаток хеша пароля и ключа сессий. С ключом подписи, чтобы по токену нельзя было
    /// ничего узнать о хеше. Пока SessionKey пуст, отпечаток тот же, что и до его появления, —
    /// выданные раньше токены продолжают действовать.
    /// </summary>
    private string StampOf(User user) =>
        Base64Url(HMACSHA256.HashData(_key, Encoding.UTF8.GetBytes("stamp:" + user.PasswordHash + user.SessionKey)))[..StampLength];

    private string Sign(string data) => Base64Url(HMACSHA256.HashData(_key, Encoding.UTF8.GetBytes(data)));

    /// <summary>Ключ из файла; если файла нет или он испорчен — новый случайный ключ (все прежние сессии сбросятся).</summary>
    private static byte[] LoadOrCreateKey(string path)
    {
        try
        {
            if (File.Exists(path))
            {
                var stored = Convert.FromBase64String(File.ReadAllText(path).Trim());
                if (stored.Length >= MinSecretLength) return stored;
            }
        }
        catch (FormatException)
        {
            // испорченный файл — перезапишем ниже
        }

        var key = RandomNumberGenerator.GetBytes(64);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, Convert.ToBase64String(key));
        Console.WriteLine($"[Echo] Создан новый ключ подписи сессий: {path}");
        return key;
    }

    private static string Base64Url(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static byte[] FromBase64Url(string s)
    {
        s = s.Replace('-', '+').Replace('_', '/');
        return Convert.FromBase64String(s.PadRight(s.Length + (4 - s.Length % 4) % 4, '='));
    }
}

/// <summary>
/// Отозванные токены: при выходе отпечаток токена записывается в RevokedTokens и до конца его срока
/// не принимается (ApiAuth.CurrentUserAsync). Так выход действует и на копию токена, если её украли.
/// Записи с истёкшим сроком удаляются попутно — таблица не растёт.
/// </summary>
public static class TokenRevocation
{
    public static Task<bool> IsRevokedAsync(EchoDbContext db, TokenClaims claims) =>
        db.RevokedTokens.AnyAsync(r => r.TokenHash == claims.Fingerprint);

    public static async Task RevokeAsync(EchoDbContext db, TokenClaims claims)
    {
        // Строки дат в формате DbTime сравниваются как даты
        var now = DbTime.Now();
        await db.RevokedTokens.Where(r => string.Compare(r.ExpiresAt, now) < 0).ExecuteDeleteAsync();

        if (await IsRevokedAsync(db, claims)) return;
        db.RevokedTokens.Add(new RevokedToken { TokenHash = claims.Fingerprint, ExpiresAt = DbTime.Stamp(claims.ExpiresUtc) });
        await db.SaveChangesAsync();
    }
}
