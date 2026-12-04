using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

/// <summary>
/// Панель модератора: пользователи (блокировка, аватары, удаление).
/// Модерация плейлистов — в PlaylistsController, каталог — в Tracks/Albums/ArtistsController.
/// </summary>
[ApiController]
[Route("api/mod")]
public class ModerationController(EchoDbContext db, TokenService tokens, IWebHostEnvironment env)
    : EchoControllerBase(db, tokens)
{
    private const int MaxReasonLength = 500;

    /// <summary>Конец «бессрочной» блокировки.</summary>
    private static readonly DateTime Forever = new(9999, 12, 31, 23, 59, 59, DateTimeKind.Utc);

    [HttpGet("users")]
    public async Task<IActionResult> GetUsers()
    {
        var (_, denied) = await RequireModeratorAsync();
        if (denied != null) return denied;

        var users = await Db.Users.AsNoTracking().OrderByDescending(u => u.UserID).ToListAsync();
        return Ok(users.Select(UserView.ForModeration).ToList());
    }

    /// <summary>
    /// Блокировка с обязательной причиной. Срок задаётся одним из способов (по приоритету):
    /// точной датой Until (UTC), числом Minutes или Days; без срока — до ручной разблокировки.
    /// </summary>
    [HttpPost("users/{id:int}/ban")]
    public async Task<IActionResult> Ban(int id, [FromBody] BanDto dto)
    {
        var (moderator, denied) = await RequireModeratorAsync();
        if (moderator == null) return denied!;

        var target = await Db.Users.FirstOrDefaultAsync(u => u.UserID == id);
        if (target == null)
            return NotFound(new { message = "Пользователь не найден" });
        if (target.UserID == moderator.UserID)
            return BadRequest(new { message = "Нельзя заблокировать самого себя" });
        if (ApiAuth.IsModerator(target))
            return BadRequest(new { message = "Нельзя заблокировать модератора" });

        var reason = TextInput.Required(dto.Reason);
        if (reason.Length == 0)
            return BadRequest(new { message = "Укажите причину блокировки" });

        var now = DateTime.UtcNow;
        var (until, error) = BanEnd(dto, now);
        if (error != null)
            return BadRequest(new { message = error });

        target.BannedUntil = DbTime.Stamp(until);
        target.BannedAt = DbTime.Stamp(now);
        target.BanReason = TextInput.Limit(reason, MaxReasonLength);
        await Db.SaveChangesAsync();

        return Ok(UserView.ForModeration(target));
    }

    [HttpPost("users/{id:int}/unban")]
    public async Task<IActionResult> Unban(int id)
    {
        var (_, denied) = await RequireModeratorAsync();
        if (denied != null) return denied;

        var target = await Db.Users.FirstOrDefaultAsync(u => u.UserID == id);
        if (target == null)
            return NotFound(new { message = "Пользователь не найден" });

        target.BannedUntil = null;
        target.BanReason = null;
        target.BannedAt = null;
        await Db.SaveChangesAsync();

        return Ok(UserView.ForModeration(target));
    }

    /// <summary>Удаляет аватар-нарушение; у пользователя снова будет буква вместо картинки.</summary>
    [HttpPost("users/{id:int}/reset-avatar")]
    public async Task<IActionResult> ResetAvatar(int id)
    {
        var (_, denied) = await RequireModeratorAsync();
        if (denied != null) return denied;

        var target = await Db.Users.FirstOrDefaultAsync(u => u.UserID == id);
        if (target == null)
            return NotFound(new { message = "Пользователь не найден" });

        var avatar = target.AvatarUrl;
        target.AvatarUrl = null;
        await Db.SaveChangesAsync();
        LocalFiles.DeleteAvatar(env, avatar);

        return Ok(UserView.ForModeration(target));
    }

    /// <summary>Удаление пользователя со всеми его данными; требует пароль модератора.</summary>
    [HttpDelete("users/{id:int}")]
    public async Task<IActionResult> DeleteUser(int id, [FromBody] PasswordDto? dto = null)
    {
        var (moderator, denied) = await RequireModeratorAsync(dto?.Password);
        if (moderator == null) return denied!;

        var target = await Db.Users.FirstOrDefaultAsync(u => u.UserID == id);
        if (target == null)
            return NotFound(new { message = "Пользователь не найден" });
        if (target.UserID == moderator.UserID)
            return BadRequest(new { message = "Нельзя удалить самого себя" });
        if (ApiAuth.IsModerator(target))
            return BadRequest(new { message = "Нельзя удалить модератора" });

        await AccountCleanup.RemoveUserAsync(Db, env, target);
        return Ok(new { message = "Пользователь удалён" });
    }

    private static (DateTime Until, string? Error) BanEnd(BanDto dto, DateTime now)
    {
        if (!string.IsNullOrWhiteSpace(dto.Until))
        {
            if (!DbTime.TryParse(dto.Until, out var until))
                return (default, "Не удалось разобрать дату окончания блокировки");
            if (until <= now.AddMinutes(1))
                return (default, "Дата окончания должна быть в будущем");
            if (until > now.AddYears(100))
                return (default, "Слишком далёкая дата окончания");
            return (until, null);
        }

        // Верхние пределы — около 100 лет, чтобы не выйти за DateTime.MaxValue
        if (dto.Minutes is > 0) return (now.AddMinutes(Math.Min(dto.Minutes.Value, 52_560_000)), null);
        if (dto.Days is > 0) return (now.AddDays(Math.Min(dto.Days.Value, 36_500)), null);
        return (Forever, null);
    }
}

public record BanDto(string? Reason, int? Days, int? Minutes, string? Until);
