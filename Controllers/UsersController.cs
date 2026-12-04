using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

/// <summary>Профиль: изменение и удаление своего аккаунта (имя, пароль, аватар) и публичные карточки пользователей.</summary>
[ApiController]
[Route("api/users")]
public class UsersController(EchoDbContext db, TokenService tokens, IWebHostEnvironment env)
    : EchoControllerBase(db, tokens)
{
    /// <summary>
    /// Смена имени, пароля и/или аватара; null — поле не меняется. Для нового пароля нужен
    /// текущий — чтобы его не сменил посторонний с открытой вкладкой. Аватар — ссылка на облако,
    /// пустая строка убирает его (загрузка файла с компьютера — POST me/avatar).
    /// После смены пароля прежние токены перестают действовать (на других устройствах сессия
    /// закончится), а этому устройству в ответе приходит новый токен.
    /// </summary>
    [HttpPut("me")]
    public async Task<IActionResult> UpdateMe([FromBody] UpdateProfileDto dto)
    {
        var user = await CurrentUserAsync();
        if (user == null)
            return Unauthorized(new { message = "Войдите, чтобы изменить профиль" });
        if (BannedResult(user) is { } banned)
            return banned;

        var username = TextInput.Required(dto.Username);
        if (username.Length > 0 && username != user.Username)
        {
            if (AccountRules.UsernameError(username) is { } usernameError)
                return BadRequest(new { message = usernameError });
            if (await AccountRules.IsUsernameTakenAsync(Db, username, exceptUserId: user.UserID))
                return BadRequest(new { message = "Это имя пользователя уже занято" });

            user.Username = username;
        }

        var passwordChanged = false;
        if (!string.IsNullOrEmpty(dto.Password))
        {
            if (PasswordRules.Error(dto.Password, "Новый пароль") is { } passwordError)
                return BadRequest(new { message = passwordError });
            if (string.IsNullOrEmpty(dto.CurrentPassword))
                return BadRequest(new { message = "Текущий пароль указан неверно" });

            // С открытой чужой вкладкой текущий пароль не подобрать: неудачи ограничены
            switch (AuthThrottle.CheckOwnPassword(user, dto.CurrentPassword))
            {
                case OwnPasswordCheck.Locked:
                    return Fail(429, AuthThrottle.WaitMessage(AuthThrottle.OwnPassword.RetryAfter(AuthThrottle.OwnKey(user)) ?? TimeSpan.Zero));
                case OwnPasswordCheck.Wrong:
                    return BadRequest(new { message = "Текущий пароль указан неверно" });
            }

            user.PasswordHash = PasswordService.Hash(user, dto.Password);
            passwordChanged = true;
        }

        string? replacedAvatar = null;
        if (dto.AvatarUrl != null)
        {
            var avatar = TextInput.Clean(dto.AvatarUrl, 500);
            if (avatar != user.AvatarUrl)
            {
                if (CloudUrl.Error(avatar, "аватар") is { } avatarError)
                    return BadRequest(new { message = avatarError });
                replacedAvatar = user.AvatarUrl;
                user.AvatarUrl = avatar;
            }
        }

        try
        {
            await Db.SaveChangesAsync();
        }
        catch (DbUpdateException)
        {
            // Имя могли занять параллельно — тогда база отклонит сохранение
            return BadRequest(new { message = "Это имя пользователя уже занято" });
        }

        // Старую картинку удаляем только после успешного сохранения
        LocalFiles.DeleteAvatar(env, replacedAvatar);
        return Ok(new
        {
            message = "Профиль обновлён",
            user = UserView.Of(user),
            token = passwordChanged ? Tokens.CreateSession(user) : null
        });
    }

    /// <summary>Загрузка аватара с компьютера: файл сохраняется на сервере, в профиль записывается его адрес /avatars/….</summary>
    [HttpPost("me/avatar")]
    [EnableRateLimiting(Security.Limits.Upload)]
    [RequestSizeLimit(LocalFiles.MaxImageBytes + 1024 * 1024)]   // запас на поля multipart
    public async Task<IActionResult> UploadMyAvatar(IFormFile? avatar, CancellationToken ct)
    {
        var user = await CurrentUserAsync();
        if (user == null)
            return Unauthorized(new { message = "Войдите, чтобы сменить аватар" });
        if (BannedResult(user) is { } banned)
            return banned;

        if (LocalFiles.ImageFileError(avatar) is { } fileError)
            return BadRequest(new { message = fileError });

        // Формат определяется по содержимому файла, а не по типу, который прислал браузер
        var (url, saveError) = await LocalFiles.SaveAvatarAsync(env, avatar!, ct);
        if (url == null)
            return BadRequest(new { message = saveError });

        var previous = user.AvatarUrl;
        user.AvatarUrl = url;
        await Db.SaveChangesAsync(ct);
        LocalFiles.DeleteAvatar(env, previous);   // старый файл — только после успешного сохранения

        return Ok(new { message = "Аватар обновлён", user = UserView.Of(user) });
    }

    /// <summary>
    /// Удаление своего аккаунта со всеми данными (AccountCleanup). Нужен текущий пароль — чтобы аккаунт
    /// не удалил посторонний с открытой вкладкой; неудачные попытки ограничены, как при смене пароля.
    /// Последний модератор удалить себя не может: сайт остался бы без управления.
    /// </summary>
    [HttpDelete("me")]
    [EnableRateLimiting(Security.Limits.Auth)]
    public async Task<IActionResult> DeleteMe([FromBody] PasswordDto? dto = null)
    {
        var user = await CurrentUserAsync();
        if (user == null)
            return Unauthorized(new { message = "Войдите, чтобы удалить аккаунт" });
        // Иначе блокировку можно было бы обойти, удалив аккаунт и зарегистрировавшись заново
        if (BannedResult(user) is { } banned)
            return banned;

        var password = dto?.Password;
        if (string.IsNullOrEmpty(password))
            return BadRequest(new { message = "Введите пароль" });
        switch (AuthThrottle.CheckOwnPassword(user, password))
        {
            case OwnPasswordCheck.Locked:
                return Fail(429, AuthThrottle.WaitMessage(AuthThrottle.OwnPassword.RetryAfter(AuthThrottle.OwnKey(user)) ?? TimeSpan.Zero));
            case OwnPasswordCheck.Wrong:
                return BadRequest(new { message = "Неверный пароль" });
        }

        if (ApiAuth.IsModerator(user) && !await Db.Users.AnyAsync(u => u.UserID != user.UserID && (u.Role == "Moderator" || u.Role == "Admin")))
            return BadRequest(new { message = "Нельзя удалить единственного модератора" });

        await AccountCleanup.RemoveUserAsync(Db, env, user);
        return Ok(new { message = "Аккаунт удалён" });
    }

    /// <summary>Публичная карточка пользователя: имя, аватар и дата регистрации (страница пользователя на сайте).</summary>
    [HttpGet("{id:int}")]
    public async Task<IActionResult> GetUser(int id)
    {
        var user = await Db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.UserID == id);
        return user == null
            ? NotFound(new { message = "Пользователь не найден" })
            : Ok(new { user.UserID, user.Username, user.AvatarUrl, user.CreatedAt });
    }
}

public record UpdateProfileDto(string? Username, string? Password, string? CurrentPassword, string? AvatarUrl);
