using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

/// <summary>
/// Обратная связь: пользователь отправляет идею, сообщение о проблеме или запрос на добавление
/// исполнителя или альбома, которых нет в каталоге; модераторы видят сообщения в своей панели и отмечают учтёнными. От спама защищают ограничения в SendFeedback.
/// Отдельно — обращение «код не пришёл» (CodeReport): его можно отправить без входа прямо из окна
/// ввода кода; модераторы видят такие обращения в том же списке.
/// </summary>
[ApiController]
[Route("api")]
public class FeedbackController(EchoDbContext db, TokenService tokens) : EchoControllerBase(db, tokens)
{
    private const int MinLength = 10;
    private const int MaxLength = 1000;
    private const int DailyLimit = 5;
    private static readonly TimeSpan Cooldown = TimeSpan.FromMinutes(2);

    /// <summary>Сколько хранится обращение «код не пришёл»: в нём адрес почты человека без аккаунта.</summary>
    public static readonly TimeSpan CodeReportLifetime = TimeSpan.FromDays(30);
    private const int CodeReportDailyLimit = 3;

    // ===== Пользователь =====

    /// <summary>
    /// Новое сообщение. Ограничения против спама: только после входа, 10–1000 символов,
    /// не чаще раза в 2 минуты, не больше 5 в сутки и без повтора одного и того же текста.
    /// </summary>
    [HttpPost("feedback")]
    public async Task<IActionResult> SendFeedback([FromBody] FeedbackDto dto)
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы отправить сообщение" });
        if (BannedResult(me) is { } banned)
            return banned;

        var text = TextInput.Required(dto.Text);
        if (text.Length < MinLength)
            return BadRequest(new { message = $"Напишите чуть подробнее — хотя бы {MinLength} символов" });
        if (text.Length > MaxLength)
            return BadRequest(new { message = $"Сообщение слишком длинное (максимум {MaxLength} символов)" });

        var now = DateTime.UtcNow;
        var dayAgo = DbTime.Stamp(now.AddDays(-1));
        var recent = await Db.Feedback.AsNoTracking()
            .Where(f => f.UserID == me.UserID && string.Compare(f.CreatedAt, dayAgo) > 0)
            .OrderByDescending(f => f.CreatedAt)
            .Select(f => new { f.CreatedAt, f.Text })
            .ToListAsync();

        if (recent.Count > 0 && DbTime.TryParse(recent[0].CreatedAt, out var last) && now - last < Cooldown)
        {
            var wait = (int)Math.Ceiling((Cooldown - (now - last)).TotalSeconds);
            return Fail(429, $"Следующее сообщение можно отправить через {wait} с");
        }
        if (recent.Count >= DailyLimit)
            return Fail(429, "На сегодня лимит сообщений исчерпан — спасибо за активность! Попробуйте завтра");
        if (recent.Any(f => string.Equals(f.Text, text, StringComparison.OrdinalIgnoreCase)))
            return BadRequest(new { message = "Такое сообщение вы уже отправляли" });

        Db.Feedback.Add(new Feedback
        {
            UserID = me.UserID,
            Kind = dto.Kind is { } kind && Feedback.Kinds.Contains(kind) ? kind : Feedback.Idea,
            Text = text,
            CreatedAt = DbTime.Stamp(now)
        });
        await Db.SaveChangesAsync();
        return Ok(new { message = "Сообщение отправлено", cooldown = (int)Cooldown.TotalSeconds });
    }

    // ===== Код подтверждения не пришёл =====

    /// <summary>
    /// Обращение «код не пришёл» — без входа: человек ещё не зарегистрирован или не может войти.
    /// От спама: общий с письмами лимит запросов с одного адреса (Security.Limits.Mail), не больше трёх
    /// обращений на почту в сутки, а повтор, пока прежнее не рассмотрено, лишь обновляет его текст.
    /// Ответ одинаковый для любой почты — по нему нельзя узнать, зарегистрирован ли адрес.
    /// </summary>
    [HttpPost("feedback/code")]
    [EnableRateLimiting(Security.Limits.Mail)]
    public async Task<IActionResult> ReportMissingCode([FromBody] CodeReportDto dto)
    {
        var email = EmailCodes.Normalize(dto.Email);
        if (!AccountRules.IsValidEmail(email))
            return BadRequest(new { message = "Укажите корректный email" });
        var purpose = dto.Purpose == EmailCode.Reset ? EmailCode.Reset : EmailCode.Register;
        var text = TextInput.Clean(dto.Text, MaxLength) ?? "";   // пояснение необязательно

        var now = DateTime.UtcNow;
        await RemoveOldCodeReportsAsync(now);

        var dayAgo = DbTime.Stamp(now.AddDays(-1));
        var recent = await Db.CodeReports
            .Where(r => r.Email == email && string.Compare(r.CreatedAt, dayAgo) > 0)
            .ToListAsync();
        var open = recent.FirstOrDefault(r => r.Purpose == purpose && r.ResolvedAt == null);
        if (open != null)
        {
            if (text.Length > 0) open.Text = text;   // уточнение к ещё не рассмотренному обращению
        }
        else
        {
            if (recent.Count >= CodeReportDailyLimit)
                return Fail(429, "С этим адресом сегодня уже писали модераторам — они разберутся. Попробуйте завтра");
            Db.CodeReports.Add(new CodeReport { Email = email, Purpose = purpose, Text = text, CreatedAt = DbTime.Stamp(now) });
        }
        await Db.SaveChangesAsync();
        return Ok(new { message = "Сообщение отправлено модераторам" });
    }

    /// <summary>Обращения «код не пришёл» старше CodeReportLifetime удаляются: адрес почты дольше не нужен.</summary>
    private Task<int> RemoveOldCodeReportsAsync(DateTime now)
    {
        var expired = DbTime.Stamp(now - CodeReportLifetime);
        return Db.CodeReports.Where(r => string.Compare(r.CreatedAt, expired) < 0).ExecuteDeleteAsync();
    }

    // ===== Модератор =====

    /// <summary>
    /// Новые (status=open) или учтённые (status=done) сообщения; самые ранние — первыми. В том же списке —
    /// обращения «код не пришёл» (kind = "code"): у них отрицательный номер, чтобы не совпасть с номерами
    /// обычных сообщений, вместо автора — адрес почты, а purpose — где ждали код (register | reset).
    /// </summary>
    [HttpGet("mod/feedback")]
    public async Task<IActionResult> GetFeedback([FromQuery] string? status)
    {
        var (_, denied) = await RequireModeratorAsync();
        if (denied != null) return denied;

        await RemoveOldCodeReportsAsync(DateTime.UtcNow);
        var done = status == "done";
        var feedback = await Db.Feedback.AsNoTracking()
            .Where(f => done ? f.ResolvedAt != null : f.ResolvedAt == null)
            .ToListAsync();
        var reports = await Db.CodeReports.AsNoTracking()
            .Where(r => done ? r.ResolvedAt != null : r.ResolvedAt == null)
            .ToListAsync();

        var userIds = feedback.Select(f => f.UserID)
            .Concat(feedback.Select(f => f.ResolvedBy).Concat(reports.Select(r => r.ResolvedBy)).OfType<int>())
            .Distinct().ToList();
        var users = await Db.Users.AsNoTracking()
            .Where(u => userIds.Contains(u.UserID))
            .ToDictionaryAsync(u => u.UserID, u => new { u.Username, u.AvatarUrl });
        string? NameOf(int? id) => id is { } by ? users.GetValueOrDefault(by)?.Username : null;

        var items = feedback.Select(f => new FeedbackItem(
                f.FeedbackID, f.Kind, f.Text, f.CreatedAt, f.ResolvedAt, f.UserID,
                users.GetValueOrDefault(f.UserID)?.Username ?? "удалённый пользователь",
                users.GetValueOrDefault(f.UserID)?.AvatarUrl, NameOf(f.ResolvedBy)))
            .Concat(reports.Select(r => new FeedbackItem(
                -r.CodeReportID, "code", r.Text, r.CreatedAt, r.ResolvedAt, 0, r.Email, null, NameOf(r.ResolvedBy),
                r.Email, r.Purpose)))
            .OrderBy(i => i.CreatedAt, StringComparer.Ordinal)
            .ToList();

        // счётчики обоих разделов — для переключателя «Новые / Учтённые»
        var other = done
            ? await Db.Feedback.CountAsync(f => f.ResolvedAt == null) + await Db.CodeReports.CountAsync(r => r.ResolvedAt == null)
            : await Db.Feedback.CountAsync(f => f.ResolvedAt != null) + await Db.CodeReports.CountAsync(r => r.ResolvedAt != null);

        return Ok(new
        {
            openCount = done ? other : items.Count,
            doneCount = done ? items.Count : other,
            items
        });
    }

    /// <summary>
    /// Отметить учтённым (done = true) или вернуть в новые (done = false). Отрицательный номер —
    /// обращение «код не пришёл» (см. GetFeedback).
    /// </summary>
    [HttpPost("mod/feedback/{id:int}/resolve")]
    public async Task<IActionResult> Resolve(int id, [FromBody] ResolveDto dto)
    {
        var (moderator, denied) = await RequireModeratorAsync();
        if (moderator == null) return denied!;

        var resolvedAt = dto.Done ? DbTime.Now() : null;
        var resolvedBy = dto.Done ? moderator.UserID : (int?)null;
        if (id < 0)
        {
            var report = await Db.CodeReports.FirstOrDefaultAsync(r => r.CodeReportID == -id);
            if (report == null)
                return NotFound(new { message = "Сообщение не найдено" });
            report.ResolvedAt = resolvedAt;
            report.ResolvedBy = resolvedBy;
        }
        else
        {
            var item = await Db.Feedback.FirstOrDefaultAsync(f => f.FeedbackID == id);
            if (item == null)
                return NotFound(new { message = "Сообщение не найдено" });
            item.ResolvedAt = resolvedAt;
            item.ResolvedBy = resolvedBy;
        }
        await Db.SaveChangesAsync();
        return Ok(new { message = dto.Done ? "Отмечено как учтённое" : "Возвращено в новые" });
    }
}

public record FeedbackDto(string? Kind, string? Text);

/// <summary>Обращение «код не пришёл»: адрес, где ждали код (register | reset), и необязательное пояснение.</summary>
public record CodeReportDto(string? Email, string? Purpose, string? Text);

public record ResolveDto(bool Done);

/// <summary>
/// Строка списка обратной связи для модератора: обычное сообщение или обращение «код не пришёл»
/// (тогда Email и Purpose заполнены, а Username — тот же адрес).
/// </summary>
public record FeedbackItem(
    int FeedbackID, string Kind, string Text, string CreatedAt, string? ResolvedAt, int UserID,
    string Username, string? AvatarUrl, string? ResolvedByName, string? Email = null, string? Purpose = null);
