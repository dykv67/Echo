using Microsoft.AspNetCore.Mvc;

/// <summary>
/// База для API-контроллеров: доступ к БД, текущий пользователь и типовые ответы с ошибкой.
/// Ошибки всегда отдаются как { message } — фронтенд показывает этот текст пользователю.
/// </summary>
[ApiController]
public abstract class EchoControllerBase(EchoDbContext db, TokenService tokens) : ControllerBase
{
    protected EchoDbContext Db { get; } = db;

    protected TokenService Tokens { get; } = tokens;

    protected Task<User?> CurrentUserAsync() => ApiAuth.CurrentUserAsync(Db, Tokens, Request);

    protected ObjectResult Fail(int status, string message) => StatusCode(status, new { message });

    /// <summary>
    /// Готовый ответ 403 заблокированному — с текстом и подробностями блокировки (ApiAuth.BanBody),
    /// по ним сайт сразу выходит из аккаунта и показывает причину и срок. null — блокировки нет.
    /// </summary>
    protected ObjectResult? BannedResult(User user) => ApiAuth.BanBody(user) is { } body ? StatusCode(403, body) : null;

    /// <summary>Текущий пользователь-модератор или готовый ответ 401/403.</summary>
    protected async Task<(User? Moderator, IActionResult? Error)> RequireModeratorAsync()
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return (null, Fail(401, "Войдите в аккаунт"));

        if (BannedResult(me) is { } banned)
            return (null, banned);

        if (!ApiAuth.IsModerator(me))
            return (null, Fail(403, "Недостаточно прав"));

        return (me, null);
    }

    /// <summary>То же, но для необратимых действий: дополнительно проверяет повторно введённый пароль.</summary>
    protected async Task<(User? Moderator, IActionResult? Error)> RequireModeratorAsync(string? password)
    {
        var (moderator, error) = await RequireModeratorAsync();
        if (moderator == null) return (null, error);

        var passwordError = ApiAuth.CheckModPassword(moderator, password);
        return passwordError == null ? (moderator, null) : (null, Fail(403, passwordError));
    }
}

/// <summary>Тело запроса с паролем модератора (подтверждение удаления).</summary>
public record PasswordDto(string? Password);
