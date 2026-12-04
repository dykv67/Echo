using System.Net;
using MailKit.Net.Smtp;
using MailKit.Security;
using MimeKit;

/// <summary>
/// Отправка писем через SMTP (MailKit). Настройки — секция Smtp в appsettings.json, пароль —
/// в secrets.json или переменной окружения Smtp__Password (см. README).
/// Пока SMTP не настроен, в режиме разработки код выводится в консоль сервера — так регистрацию
/// можно проверять без почтового ящика. На рабочем сервере без SMTP письма не «отправляются»
/// вовсе: коды подтверждения не должны оседать в логах. Исключение — Smtp:ToConsole = true,
/// которое владелец включает сам (см. ToConsole).
/// </summary>
public class Mailer(IConfiguration config, IHostEnvironment env, ILogger<Mailer> log)
{
    private string Host => config["Smtp:Host"] ?? "";
    private int Port => int.TryParse(config["Smtp:Port"], out var port) ? port : 587;
    private string User => config["Smtp:User"] ?? "";

    // Пароль приложения Google показывается группами через пробел — пробелы не нужны
    private string Password => (config["Smtp:Password"] ?? "").Replace(" ", "");
    private string FromName => config["Smtp:FromName"] is { Length: > 0 } name ? name : "Echo";

    public bool IsConfigured => Host.Length > 0 && User.Length > 0 && Password.Length > 0;

    /// <summary>
    /// Smtp:ToConsole = true — письма не отправляются, коды печатаются в консоль сервера, которую видит
    /// только его владелец. Для случая, когда сеть не пропускает почтовые порты (465/587), а сайт
    /// показывают знакомым: код им пересылают вручную. Включается только явно, в любом режиме.
    /// </summary>
    private bool ToConsole => bool.TryParse(config["Smtp:ToConsole"], out var on) && on;

    /// <summary>Письмо с кодом подтверждения. false — отправить не удалось (подробности в логе).</summary>
    public async Task<bool> SendCodeAsync(string to, string code, string purpose, string? username, CancellationToken ct = default)
    {
        var (subject, intro) = purpose == EmailCode.Reset
            ? ("Восстановление пароля Echo", "Вы запросили смену пароля. Введите этот код на сайте:")
            : ("Код подтверждения Echo", "Чтобы завершить регистрацию, введите этот код на сайте:");

        if (ToConsole)
        {
            Console.WriteLine($"[Echo] Письмо не отправляется (Smtp:ToConsole). {subject} для {to}: {code}");
            return true;
        }

        if (!IsConfigured)
        {
            if (!env.IsDevelopment())
            {
                log.LogError("SMTP не настроен: письмо на {To} не отправлено", to);
                return false;
            }

            // Режим разработки: письмо «отправляется» в консоль
            Console.WriteLine($"[Echo] SMTP не настроен. {subject} для {to}: {code}");
            return true;
        }

        var greeting = string.IsNullOrWhiteSpace(username) ? "Здравствуйте!" : $"Привет, {username}!";
        using var message = new MimeMessage();
        message.From.Add(new MailboxAddress(FromName, User));
        message.To.Add(MailboxAddress.Parse(to));
        message.Subject = subject;
        message.Body = new BodyBuilder
        {
            TextBody = $"{greeting}\n\n{intro}\n\n{code}\n\nКод действует {EmailCodes.Lifetime.TotalMinutes:0} минут. " +
                       "Если это были не вы, просто проигнорируйте письмо.\n\n— Echo",
            HtmlBody = CodeHtml(greeting, intro, code)
        }.ToMessageBody();

        // Ход отправки виден в консоли сервера — по нему проще понять, где застряло письмо
        Console.WriteLine($"[Echo] SMTP: отправка письма на {to} через {Host}:{Port}…");
        try
        {
            // Без ответа сервера не ждём дольше 20 с (по умолчанию MailKit ждёт 2 минуты)
            using var smtp = new SmtpClient { Timeout = 20_000 };
            // Auto: порт 465 — TLS сразу, 587 — STARTTLS
            await smtp.ConnectAsync(Host, Port, SecureSocketOptions.Auto, ct);
            await smtp.AuthenticateAsync(User, Password, ct);
            await smtp.SendAsync(message, ct);
            await smtp.DisconnectAsync(true, ct);
            Console.WriteLine("[Echo] SMTP: письмо отправлено");
            return true;
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            // Неверный пароль приложения, недоступный сервер, отклонённый адрес и т.п.
            Console.WriteLine($"[Echo] SMTP: ошибка — {e.GetType().Name}: {e.Message}");
            log.LogError(e, "Не удалось отправить письмо на {To}", to);
            return false;
        }
    }

    /// <summary>HTML-версия письма: тёмная карточка в стиле сайта, код крупно.</summary>
    private static string CodeHtml(string greeting, string intro, string code) => $"""
        <div style="background:#0b0b0f;padding:32px 16px;font-family:Arial,Helvetica,sans-serif">
          <div style="max-width:420px;margin:0 auto;background:#17171c;border-radius:20px;padding:28px;color:#f2f2f5">
            <div style="font-size:20px;font-weight:700;margin-bottom:18px">Echo</div>
            <p style="margin:0 0 8px;font-size:15px">{WebUtility.HtmlEncode(greeting)}</p>
            <p style="margin:0 0 20px;font-size:15px;color:#a9a9b3">{intro}</p>
            <div style="font-size:34px;font-weight:700;letter-spacing:10px;text-align:center;background:#0b0b0f;border-radius:14px;padding:16px 0">{code}</div>
            <p style="margin:20px 0 0;font-size:13px;color:#7c7c86">Код действует {EmailCodes.Lifetime.TotalMinutes:0} минут. Если это были не вы, просто проигнорируйте письмо.</p>
          </div>
        </div>
        """;
}
