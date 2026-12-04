using System.ComponentModel.DataAnnotations;

/// <summary>Аккаунт: обычный пользователь или модератор (Role).</summary>
public class User
{
    [Key]
    public int UserID { get; set; }

    /// <summary>Уникально без учёта регистра (см. AccountRules.IsUsernameTakenAsync).</summary>
    public string Username { get; set; } = string.Empty;

    /// <summary>В том написании, как ввёл пользователь; поиск по почте — без учёта регистра.</summary>
    public string Email { get; set; } = string.Empty;

    /// <summary>
    /// Хеш PasswordHasher. Открытые пароли из первых версий базы переводятся в хеши при запуске
    /// сервера (DatabaseSchema.HashLegacyPasswords), поэтому здесь всегда хеш.
    /// </summary>
    public string PasswordHash { get; set; } = string.Empty;

    /// <summary>User, Moderator или Admin.</summary>
    public string Role { get; set; } = "User";

    public string CreatedAt { get; set; } = DbTime.Now();

    /// <summary>Конец блокировки (UTC); 9999-12-31 означает бессрочную.</summary>
    public string? BannedUntil { get; set; }

    public string? BanReason { get; set; }

    public string? BannedAt { get; set; }

    public string? AvatarUrl { get; set; }

    /// <summary>
    /// Случайная строка, которая входит в отпечаток токенов (TokenService.StampOf). «Выйти на других
    /// устройствах» меняет её — и все выданные раньше токены перестают действовать. null — не менялась.
    /// </summary>
    public string? SessionKey { get; set; }

    /// <summary>
    /// С какого момента показывать историю прослушиваний в медиатеке: «Очистить историю» ставит сюда
    /// текущее время. Сами прослушивания остаются — на них держатся счётчики и рекомендации.
    /// </summary>
    public string? HistoryClearedAt { get; set; }
}

/// <summary>
/// Токен, с которым вышли из аккаунта (см. TokenRevocation). Хранится только отпечаток —
/// SHA-256 от подписи токена — и до конца срока самого токена: после него токен недействителен и так.
/// </summary>
public class RevokedToken
{
    [Key]
    public string TokenHash { get; set; } = string.Empty;

    public string ExpiresAt { get; set; } = string.Empty;
}

/// <summary>
/// Код подтверждения, отправленный на почту (см. EmailCodes). На пару «почта + назначение» —
/// не больше одной записи: повторная отправка заменяет код в ней же.
/// </summary>
public class EmailCode
{
    public const string Register = "register";
    public const string Reset = "reset";

    [Key]
    public int EmailCodeID { get; set; }

    /// <summary>Почта в нижнем регистре.</summary>
    public string Email { get; set; } = string.Empty;

    /// <summary>Register — регистрация, Reset — восстановление пароля.</summary>
    public string Purpose { get; set; } = string.Empty;

    /// <summary>"соль:SHA-256(соль + код)" — сам код в базе не хранится.</summary>
    public string CodeHash { get; set; } = string.Empty;

    public string ExpiresAt { get; set; } = string.Empty;

    /// <summary>Неверные попытки ввода текущего кода.</summary>
    public int Attempts { get; set; }

    /// <summary>Когда отправлено последнее письмо — для паузы перед повторной отправкой.</summary>
    public string SentAt { get; set; } = string.Empty;

    /// <summary>Сколько писем отправлено с начала окна SendWindowStart — защита от рассылки на чужую почту.</summary>
    public int SendCount { get; set; }

    public string SendWindowStart { get; set; } = string.Empty;

    // Данные будущего аккаунта: при регистрации пользователь создаётся только после ввода кода

    public string? Username { get; set; }

    /// <summary>Почта в том написании, как её ввёл пользователь.</summary>
    public string? DisplayEmail { get; set; }

    public string? PasswordHash { get; set; }
}

/// <summary>Представления пользователя для ответов API.</summary>
public static class UserView
{
    public static object Of(User user) => new
    {
        userId = user.UserID,
        username = user.Username,
        email = user.Email,
        role = user.Role,
        avatarUrl = user.AvatarUrl,
        isModerator = ApiAuth.IsModerator(user),
        greeting = Greetings.For(user)   // окно при открытии сайта; null — не показывать
    };

    /// <summary>Расширенная карточка для панели модератора: с датами и состоянием блокировки.</summary>
    public static object ForModeration(User user) => new
    {
        userId = user.UserID,
        username = user.Username,
        email = user.Email,
        role = user.Role,
        avatarUrl = user.AvatarUrl,
        createdAt = user.CreatedAt,
        bannedUntil = user.BannedUntil,
        bannedAt = user.BannedAt,
        banReason = user.BanReason,
        isBanned = ApiAuth.BanMessage(user) != null,
        isModerator = ApiAuth.IsModerator(user)
    };
}
