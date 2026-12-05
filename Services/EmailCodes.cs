using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;

/// <summary>
/// Шестизначные коды подтверждения почты: выдача, ограничения и проверка.
///   • код живёт 15 минут, на него даётся 5 попыток ввода;
///   • повторно отправить можно не раньше чем через минуту и не больше 5 писем в час —
///     чтобы через сайт нельзя было засыпать чужой ящик;
///   • в базе лежит только соль и хеш кода.
/// </summary>
public static class EmailCodes
{
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(15);
    public static readonly TimeSpan ResendCooldown = TimeSpan.FromMinutes(1);
    private static readonly TimeSpan SendWindow = TimeSpan.FromHours(1);
    private const int MaxSendsPerWindow = 5;
    private const int MaxAttempts = 5;

    public static string Normalize(string? email) => (email ?? "").Trim().ToLowerInvariant();

    public static Task<EmailCode?> FindAsync(EchoDbContext db, string email, string purpose) =>
        db.EmailCodes.FirstOrDefaultAsync(c => c.Email == email && c.Purpose == purpose);

    /// <summary>
    /// Генерирует новый код и отправляет письмо. fill дописывает в запись данные будущего аккаунта.
    /// Запись сохраняется только после успешной отправки. Возвращает текст ошибки или null.
    /// </summary>
    public static async Task<string?> IssueAsync(
        EchoDbContext db, Mailer mailer, string email, string purpose, string? username, Action<EmailCode>? fill = null)
    {
        var now = DateTime.UtcNow;

        // Попутно чистим давно истёкшие коды (строки дат в формате DbTime сравниваются как даты)
        var stale = DbTime.Stamp(now.AddDays(-1));
        await db.EmailCodes.Where(c => string.Compare(c.ExpiresAt, stale) < 0).ExecuteDeleteAsync();

        var entry = await FindAsync(db, email, purpose);
        if (entry != null && SinceSent(entry, now) is { } since && since < ResendCooldown)
            return $"Новый код можно запросить через {Math.Ceiling((ResendCooldown - since).TotalSeconds):0} с";

        entry ??= new EmailCode { Email = email, Purpose = purpose };

        // Окно «не больше 5 писем в час»
        if (!DbTime.TryParse(entry.SendWindowStart, out var windowStart) || now - windowStart > SendWindow)
        {
            entry.SendWindowStart = DbTime.Stamp(now);
            entry.SendCount = 0;
        }
        if (entry.SendCount >= MaxSendsPerWindow)
            return "Слишком много писем на этот адрес. Попробуйте через час";

        var code = RandomNumberGenerator.GetInt32(0, 1_000_000).ToString("D6", CultureInfo.InvariantCulture);
        if (!await mailer.SendCodeAsync(email, code, purpose, username))
            return "Не удалось отправить письмо. Проверьте адрес или попробуйте позже";

        var sentAt = DateTime.UtcNow;
        entry.CodeHash = Hash(code);
        entry.ExpiresAt = DbTime.Stamp(sentAt + Lifetime);
        entry.SentAt = DbTime.Stamp(sentAt);
        entry.SendCount++;
        entry.Attempts = 0;
        fill?.Invoke(entry);

        if (entry.EmailCodeID == 0) db.EmailCodes.Add(entry);
        await db.SaveChangesAsync();
        return null;
    }

    /// <summary>
    /// Проверяет введённый код. При успехе возвращает запись (её удаляет вызывающий код вместе
    /// со своими изменениями), иначе — текст ошибки. Неверная попытка сохраняется сразу.
    /// </summary>
    public static async Task<(EmailCode? Entry, string? Error)> CheckAsync(EchoDbContext db, string email, string purpose, string? code)
    {
        var entry = await FindAsync(db, email, purpose);
        if (entry == null)
            return (null, "Код не запрашивался или уже использован. Запросите новый");
        if (!DbTime.TryParse(entry.ExpiresAt, out var expires) || expires < DateTime.UtcNow)
            return (null, "Срок действия кода истёк. Запросите новый");
        if (entry.Attempts >= MaxAttempts)
            return (null, "Слишком много неверных попыток. Запросите новый код");

        var digits = new string((code ?? "").Where(char.IsAsciiDigit).ToArray());
        if (digits.Length == 6 && Verify(entry.CodeHash, digits))
            return (entry, null);

        entry.Attempts++;
        await db.SaveChangesAsync();
        var left = MaxAttempts - entry.Attempts;
        return (null, left > 0 ? $"Неверный код. Осталось попыток: {left}" : "Неверный код. Попытки закончились — запросите новый");
    }

    /// <summary>Через сколько секунд можно запросить письмо снова (для таймера на кнопке).</summary>
    public static int ResendInSeconds(EmailCode? entry)
    {
        if (entry == null || SinceSent(entry, DateTime.UtcNow) is not { } since) return 0;
        return Math.Max(0, (int)Math.Ceiling((ResendCooldown - since).TotalSeconds));
    }

    private static TimeSpan? SinceSent(EmailCode entry, DateTime now) =>
        DbTime.TryParse(entry.SentAt, out var sent) ? now - sent : null;

    private static string Hash(string code)
    {
        var salt = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
        return salt + ":" + Digest(salt, code);
    }

    private static bool Verify(string stored, string code)
    {
        var parts = stored.Split(':');
        return parts.Length == 2 && CryptographicOperations.FixedTimeEquals(
            Encoding.ASCII.GetBytes(parts[1]), Encoding.ASCII.GetBytes(Digest(parts[0], code)));
    }

    private static string Digest(string salt, string code) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(salt + code)));
}
