using System.Net;
using MailKit.Net.Smtp;
using MailKit.Security;
using MimeKit;

/// <summary>
/// Отправка писем через SMTP (MailKit). Адрес и пароль отправителя можно хранить в User Secrets
/// при разработке, в secrets.json или в переменных окружения (см. README).
/// Для локальных тестов без учётных данных SMTP код можно получить в консоли сервера.
/// </summary>
public class Mailer(IConfiguration config, IHostEnvironment env, ILogger<Mailer> log)
{
    private string Host => config["Smtp:Host"]?.Trim() ?? "";
    private int Port => int.TryParse(config["Smtp:Port"], out var port) ? port : 587;
    private string User => config["Smtp:User"]?.Trim() ?? "";

    // Пароль приложения Google показывается группами через пробел — пробелы не нужны
    private string Password => (config["Smtp:Password"] ?? "").Trim().Replace(" ", "");
    private string FromName => config["Smtp:FromName"] is { Length: > 0 } name ? name : "Echo";

    /// <summary>
    /// Используется консоль сервера при явном Smtp:ToConsole или при локальном запуске без
    /// учётных данных SMTP. Частично настроенный SMTP считается ошибкой настройки.
    /// </summary>
    public bool UsesConsole =>
        (bool.TryParse(config["Smtp:ToConsole"], out var on) && on)
        || (env.IsDevelopment() && User.Length == 0 && Password.Length == 0);

    /// <summary>Письмо с кодом подтверждения. false — отправить не удалось (подробности в логе).</summary>
    public async Task<bool> SendCodeAsync(string to, string code, string purpose, string? username, CancellationToken ct = default)
    {
        var (subject, intro) = purpose == EmailCode.Reset
            ? ("Восстановление пароля Echo", "Вы запросили смену пароля. Введите этот код на сайте:")
            : ("Код подтверждения Echo", "Чтобы завершить регистрацию, введите этот код на сайте:");

        if (UsesConsole)
        {
            Console.WriteLine($"[Echo] Тестовый код. {subject} для {to}: {code}");
            return true;
        }

        if (Host.Length == 0 || User.Length == 0 || Password.Length == 0)
        {
            log.LogError("SMTP не настроен. Укажите Smtp:Host, Smtp:User и Smtp:Password");
            return false;
        }

        try
        {
            var greeting = string.IsNullOrWhiteSpace(username) ? "Здравствуйте!" : $"Привет, {username}!";
            using var message = new MimeMessage();
            message.From.Add(new MailboxAddress(FromName, User));
            message.To.Add(MailboxAddress.Parse(to));
            message.Subject = subject;
            message.Body = new BodyBuilder
            {
                TextBody = $"{greeting}\n\n{intro}\n\n{code}\n\nКод действует {EmailCodes.Lifetime.TotalMinutes:0} минут. " +
                           "Если это были не вы, просто проигнорируйте письмо.\n\nEcho",
                HtmlBody = CodeHtml(greeting, intro, code)
            }.ToMessageBody();

            using var smtp = new SmtpClient { Timeout = 20_000 };
            var security = Port == 465 ? SecureSocketOptions.SslOnConnect : SecureSocketOptions.StartTls;
            await smtp.ConnectAsync(Host, Port, security, ct);
            await smtp.AuthenticateAsync(User, Password, ct);
            await smtp.SendAsync(message, ct);

            // Положительный ответ на DATA подтверждает приём письма. Ответ на QUIT для этого не нужен.
            log.LogInformation("SMTP принял письмо с кодом");
            return true;
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            log.LogError(e, "Не удалось отправить код через {Host}:{Port}", Host, Port);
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
