using System.Data.Common;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

/// <summary>
/// Вход, регистрация с подтверждением почты и восстановление пароля.
/// Регистрация в два шага: register проверяет данные и отправляет код, аккаунт создаётся
/// только в register/confirm после ввода кода. Восстановление: password/forgot → password/reset.
///
/// Защита от перебора: частота запросов ограничена политиками Security.Limits (по IP), неудачные
/// входы считает AuthThrottle (по аккаунту), попытки ввода кода — EmailCodes.
/// </summary>
[ApiController]
[Route("api/auth")]
public class AuthController(EchoDbContext db, TokenService tokens, Mailer mailer, IWebHostEnvironment env, ILogger<AuthController> log)
    : EchoControllerBase(db, tokens)
{
    // ===== Регистрация =====

    /// <summary>Шаг 1: проверка данных и письмо с кодом. Аккаунт пока не создаётся.</summary>
    [HttpPost("register")]
    [EnableRateLimiting(Security.Limits.Mail)]
    public async Task<IActionResult> Register([FromBody] RegisterDto dto)
    {
        var username = TextInput.Required(dto.Username);
        var email = TextInput.Required(dto.Email);

        if (AccountRules.UsernameError(username) is { } usernameError)
            return BadRequest(new { message = usernameError });
        if (!AccountRules.IsValidEmail(email))
            return BadRequest(new { message = "Укажите корректный email" });
        if (PasswordRules.Error(dto.Password) is { } passwordError)
            return BadRequest(new { message = passwordError });
        if (await RegistrationConflictAsync(EmailCodes.Normalize(email), username) is { } conflict)
            return BadRequest(new { message = conflict });

        // Хеш считается сразу: открытый пароль не хранится даже в ожидающей записи
        var passwordHash = PasswordService.Hash(new User { Username = username, Email = email }, dto.Password!);
        var key = EmailCodes.Normalize(email);
        var error = await EmailCodes.IssueAsync(Db, mailer, key, EmailCode.Register, username, entry =>
        {
            entry.Username = username;
            entry.DisplayEmail = email;
            entry.PasswordHash = passwordHash;
        });
        return error != null
            ? BadRequest(new { message = error })
            : Ok(await CodeSentResponseAsync(key, EmailCode.Register));
    }

    /// <summary>Шаг 2: код верный — создаём аккаунт и сразу входим.</summary>
    [HttpPost("register/confirm")]
    [EnableRateLimiting(Security.Limits.Auth)]
    public async Task<IActionResult> ConfirmRegistration([FromBody] CodeDto dto)
    {
        var key = EmailCodes.Normalize(dto.Email);
        var (entry, error) = await EmailCodes.CheckAsync(Db, key, EmailCode.Register, dto.Code);
        if (entry == null)
            return BadRequest(new { message = error });

        // Пока вводили код, почту или имя мог занять кто-то другой
        var username = entry.Username ?? "";
        if (await RegistrationConflictAsync(key, username) is { } conflict)
            return BadRequest(new { message = conflict });

        var user = new User
        {
            Username = username,
            Email = entry.DisplayEmail ?? key,
            PasswordHash = entry.PasswordHash ?? "",
            Role = "User"
        };
        Db.Users.Add(user);
        Db.EmailCodes.Remove(entry);
        await Db.SaveChangesAsync();

        await LinkGuestAsync(user);
        return Ok(AuthResponse(user, "Почта подтверждена, добро пожаловать!"));
    }

    // ===== Восстановление пароля =====

    /// <summary>
    /// Шаг 1: письмо с кодом на почту существующего аккаунта. Ответ одинаковый для любой почты —
    /// по нему нельзя проверить, зарегистрирован ли адрес (см. ResetCodeForUnknownAsync).
    /// </summary>
    [HttpPost("password/forgot")]
    [EnableRateLimiting(Security.Limits.Mail)]
    public async Task<IActionResult> ForgotPassword([FromBody] EmailDto dto)
    {
        var key = EmailCodes.Normalize(dto.Email);
        var user = await FindByEmailAsync(key);
        if (user == null)
            return await ResetCodeForUnknownAsync(key);

        var error = await EmailCodes.IssueAsync(Db, mailer, key, EmailCode.Reset, user.Username);
        return error != null
            ? BadRequest(new { message = error })
            : Ok(await CodeSentResponseAsync(key, EmailCode.Reset));
    }

    /// <summary>Шаг 2: верный код + новый пароль — пароль меняется, пользователь входит.</summary>
    [HttpPost("password/reset")]
    [EnableRateLimiting(Security.Limits.Auth)]
    public async Task<IActionResult> ResetPassword([FromBody] ResetPasswordDto dto)
    {
        if (PasswordRules.Error(dto.Password) is { } passwordError)
            return BadRequest(new { message = passwordError });

        var key = EmailCodes.Normalize(dto.Email);
        var (entry, error) = await EmailCodes.CheckAsync(Db, key, EmailCode.Reset, dto.Code);
        if (entry == null)
            return BadRequest(new { message = error });

        var user = await FindByEmailAsync(key);
        if (user == null)
            return BadRequest(new { message = "Аккаунт с такой почтой не найден" });

        // Новый хеш — новый отпечаток в токенах: все прежние сессии (в том числе чужая, если пароль
        // меняют из-за взлома) перестают действовать
        user.PasswordHash = PasswordService.Hash(user, dto.Password!);
        Db.EmailCodes.Remove(entry);
        await Db.SaveChangesAsync();

        // Пароль сменить можно и заблокированному, но войти — нет
        if (BannedResult(user) is { } banned)
            return banned;

        await LinkGuestAsync(user);
        return Ok(AuthResponse(user, "Пароль изменён"));
    }

    /// <summary>Повторная отправка кода — для любого из сценариев (purpose: register | reset).</summary>
    [HttpPost("code/resend")]
    [EnableRateLimiting(Security.Limits.Mail)]
    public async Task<IActionResult> ResendCode([FromBody] ResendDto dto)
    {
        var key = EmailCodes.Normalize(dto.Email);
        var purpose = dto.Purpose == EmailCode.Reset ? EmailCode.Reset : EmailCode.Register;

        string? username;
        if (purpose == EmailCode.Register)
        {
            // Повторно отправляем только для начатой регистрации — данные аккаунта лежат в ней
            var pending = await EmailCodes.FindAsync(Db, key, purpose);
            if (pending == null)
                return BadRequest(new { message = "Регистрация не найдена. Заполните форму заново" });
            username = pending.Username;
        }
        else
        {
            var user = await FindByEmailAsync(key);
            if (user == null)
                return await ResetCodeForUnknownAsync(key);
            username = user.Username;
        }

        var error = await EmailCodes.IssueAsync(Db, mailer, key, purpose, username);
        return error != null
            ? BadRequest(new { message = error })
            : Ok(await CodeSentResponseAsync(key, purpose));
    }

    [HttpPost("login")]
    [EnableRateLimiting(Security.Limits.Auth)]
    public async Task<IActionResult> Login([FromBody] LoginDto dto)
    {
        var email = EmailCodes.Normalize(dto.Email);
        var password = dto.Password ?? "";

        // Перебор паролей: сначала лимит неудач — до какой-либо проверки
        var ip = Security.ClientIp(HttpContext);
        var addressKey = AuthThrottle.LoginKey(email, ip);
        var wait = AuthThrottle.LoginFromAddress.RetryAfter(addressKey) ?? AuthThrottle.LoginFromIp.RetryAfter(ip);
        if (wait != null)
            return Fail(429, AuthThrottle.WaitMessage(wait.Value));

        var user = await FindByEmailAsync(email);
        if (user == null)
        {
            // Регистрация начата, но почта не подтверждена — предлагаем ввести код
            var pending = await EmailCodes.FindAsync(Db, email, EmailCode.Register);
            if (pending?.PasswordHash != null && PasswordService.Verify(new User { PasswordHash = pending.PasswordHash }, password))
                return Conflict(new
                {
                    message = mailer.UsesConsole
                        ? "Почта не подтверждена. Введите код из консоли сервера"
                        : "Почта не подтверждена. Введите код из письма",
                    pending = true,
                    email,
                    codeInConsole = mailer.UsesConsole,
                    resendIn = EmailCodes.ResendInSeconds(pending)
                });

            if (pending == null) PasswordService.SpendVerifyTime(password);   // ответ не быстрее, чем для существующего аккаунта
            return LoginFailed(addressKey, ip);
        }

        var result = PasswordService.Check(user, password);
        if (result == PasswordVerificationResult.Failed)
            return LoginFailed(addressKey, ip);

        AuthThrottle.LoginFromAddress.Reset(addressKey);
        if (BannedResult(user) is { } banned)
            return banned;

        // Пароль модератора из старого README известен всем — на открытом сервере с ним не пускаем
        if (!env.IsDevelopment() && ApiAuth.IsModerator(user) && password == ApiAuth.PublishedDefaultPassword)
            return Fail(403, "Пароль модератора по умолчанию нельзя использовать на открытом сервере. Смените его, запустив сайт в режиме разработки");

        // Хеш старого формата (меньше итераций) — пересчитываем, пока известен пароль
        if (result == PasswordVerificationResult.SuccessRehashNeeded)
        {
            user.PasswordHash = PasswordService.Hash(user, password);
            await Db.SaveChangesAsync();
        }

        await LinkGuestAsync(user);
        return Ok(AuthResponse(user, "Успешный вход"));
    }

    /// <summary>Неудачный вход: одинаковый ответ для «нет аккаунта» и «неверный пароль», попытка засчитывается.</summary>
    private IActionResult LoginFailed(string addressKey, string ip)
    {
        AuthThrottle.LoginFromAddress.Fail(addressKey);
        AuthThrottle.LoginFromIp.Fail(ip);
        return Unauthorized(new { message = "Неверный email или пароль" });
    }

    /// <summary>Выход: текущий токен больше не принимается, даже если его успели скопировать.</summary>
    [HttpPost("logout")]
    public async Task<IActionResult> Logout()
    {
        if (Tokens.Read(Request) is { } claims)
            await TokenRevocation.RevokeAsync(Db, claims);
        return Ok(new { message = "Вы вышли из аккаунта" });
    }

    /// <summary>
    /// «Выйти на других устройствах»: ключ сессий пользователя меняется, и все выданные раньше токены
    /// перестают действовать (TokenService.StampOf). Этому устройству в ответе приходит новый токен.
    /// </summary>
    [HttpPost("logout-others")]
    [EnableRateLimiting(Security.Limits.Auth)]
    public async Task<IActionResult> LogoutOthers()
    {
        var user = await CurrentUserAsync();
        if (user == null)
            return Unauthorized(new { message = "Сессия истекла" });

        user.SessionKey = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
        await Db.SaveChangesAsync();
        return Ok(new { message = "Вы вышли на всех других устройствах", token = Tokens.CreateSession(user) });
    }

    /// <summary>Восстановление сессии при загрузке страницы.</summary>
    [HttpGet("me")]
    public async Task<IActionResult> Me()
    {
        if (Tokens.GetUserId(Request) == null)
            return Unauthorized(new { message = "Сессия истекла" });

        // Пользователя нет или пароль с тех пор сменили — токен больше не действует
        var user = await CurrentUserAsync();
        if (user == null)
            return Unauthorized(new { message = "Сессия истекла" });

        if (BannedResult(user) is { } banned)
            return banned;

        await LinkGuestAsync(user);
        return Ok(UserView.Of(user));
    }

    /// <summary>Почта или имя уже заняты существующим аккаунтом — текст ошибки, иначе null.</summary>
    private async Task<string?> RegistrationConflictAsync(string emailKey, string username)
    {
        if (await FindByEmailAsync(emailKey) != null)
            return "Пользователь с таким email уже существует";
        if (await AccountRules.IsUsernameTakenAsync(Db, username))
            return "Это имя пользователя уже занято";
        return null;
    }

    /// <summary>
    /// Аккаунт по почте без учёта регистра. Сравнение идёт в SQL (lower() в SQLite понимает только
    /// латиницу): для адресов почты этого достаточно, и не нужно загружать всех пользователей.
    /// </summary>
    private Task<User?> FindByEmailAsync(string emailKey) =>
        Db.Users.FirstOrDefaultAsync(u => u.Email.ToLower() == emailKey);

    private async Task<object> CodeSentResponseAsync(string emailKey, string purpose) => new
    {
        message = CodeSentMessage(emailKey, purpose),
        email = emailKey,
        codeInConsole = mailer.UsesConsole,
        resendIn = EmailCodes.ResendInSeconds(await EmailCodes.FindAsync(Db, emailKey, purpose))
    };

    // При сбросе пароля текст осторожный: тот же ответ получает и почта, для которой аккаунта нет
    private string CodeSentMessage(string emailKey, string purpose)
    {
        if (mailer.UsesConsole)
            return purpose == EmailCode.Reset
                ? "Если аккаунт с этой почтой есть, код выведен в консоль сервера"
                : "Код выведен в консоль сервера";

        return purpose == EmailCode.Reset
            ? "Если аккаунт с этой почтой есть, код отправлен на " + emailKey
            : "Код отправлен на " + emailKey;
    }

    /// <summary>
    /// Запрос кода сброса для почты без аккаунта. Отвечаем так же, как при настоящей отправке, —
    /// иначе через «Забыли пароль?» можно было бы проверить, зарегистрирован ли адрес. Письмо
    /// не отправляется, а ответ задерживается примерно на время отправки, чтобы не выдать себя скоростью.
    /// </summary>
    private async Task<IActionResult> ResetCodeForUnknownAsync(string emailKey)
    {
        await Task.Delay(Random.Shared.Next(700, 1600), HttpContext.RequestAborted);
        return Ok(new
        {
            message = CodeSentMessage(emailKey, EmailCode.Reset),
            email = emailKey,
            codeInConsole = mailer.UsesConsole,
            resendIn = (int)EmailCodes.ResendCooldown.TotalSeconds
        });
    }

    /// <summary>
    /// Гость, вошедший в аккаунт, становится этим пользователем (см. GuestIdentity).
    /// Сбой привязки не должен мешать входу: статистика гостя не критична, поэтому только пишем в лог.
    /// </summary>
    private async Task LinkGuestAsync(User user)
    {
        try
        {
            await GuestIdentity.LinkAsync(Db, GuestIdentity.FromRequest(Request), user.UserID);
        }
        catch (Exception e) when (e is DbException or DbUpdateException or InvalidOperationException)
        {
            log.LogWarning(e, "Не удалось привязать гостя к пользователю {UserId}", user.UserID);
        }
    }

    private object AuthResponse(User user, string message) => new
    {
        message,
        token = Tokens.CreateSession(user),
        user = UserView.Of(user)
    };
}

public record RegisterDto(string? Username, string? Email, string? Password);

public record CodeDto(string? Email, string? Code);

public record EmailDto(string? Email);

public record ResetPasswordDto(string? Email, string? Code, string? Password);

public record ResendDto(string? Email, string? Purpose);

public record LoginDto(string? Email, string? Password);
