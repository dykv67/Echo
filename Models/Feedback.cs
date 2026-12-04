using System.ComponentModel.DataAnnotations;

/// <summary>
/// Сообщение пользователя модераторам: идея по улучшению сайта, сообщение о проблеме
/// или запрос — добавить в каталог исполнителя или альбом, которого на сайте нет.
/// Пока ResolvedAt пуст — сообщение «новое», после отметки модератора — «учтённое».
/// </summary>
public class Feedback
{
    public const string Idea = "idea";
    public const string Bug = "bug";
    public const string Request = "request";

    /// <summary>Все допустимые типы; неизвестный тип с клиента сохраняется как идея.</summary>
    public static readonly string[] Kinds = [Idea, Bug, Request];

    [Key]
    public int FeedbackID { get; set; }

    public int UserID { get; set; }

    /// <summary>Idea, Bug или Request.</summary>
    public string Kind { get; set; } = Idea;

    public string Text { get; set; } = string.Empty;

    public string CreatedAt { get; set; } = DbTime.Now();

    /// <summary>Когда модератор отметил сообщение учтённым; null — ещё не рассмотрено.</summary>
    public string? ResolvedAt { get; set; }

    /// <summary>Кто из модераторов отметил.</summary>
    public int? ResolvedBy { get; set; }
}

/// <summary>
/// Обращение к модераторам «код не пришёл»: человек ждёт код подтверждения на почту (регистрация
/// или восстановление пароля), а письма нет. Аккаунта у него ещё нет или войти он не может, поэтому
/// вместо пользователя указан адрес почты — по нему модератор проверяет, нет ли в адресе ошибки,
/// и может ответить. Модератор видит обращение среди обратной связи (тип «Код не пришёл»).
/// Хранится 30 дней (FeedbackController.CodeReportLifetime).
/// </summary>
public class CodeReport
{
    [Key]
    public int CodeReportID { get; set; }

    /// <summary>Адрес, на который не пришёл код, — как его ввёл человек.</summary>
    public string Email { get; set; } = string.Empty;

    /// <summary>EmailCode.Register — регистрация, EmailCode.Reset — восстановление пароля.</summary>
    public string Purpose { get; set; } = EmailCode.Register;

    /// <summary>Пояснение от человека; может быть пустым.</summary>
    public string Text { get; set; } = string.Empty;

    public string CreatedAt { get; set; } = DbTime.Now();

    /// <summary>Когда модератор отметил обращение учтённым; null — ещё не рассмотрено.</summary>
    public string? ResolvedAt { get; set; }

    /// <summary>Кто из модераторов отметил.</summary>
    public int? ResolvedBy { get; set; }
}
