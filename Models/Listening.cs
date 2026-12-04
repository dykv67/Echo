using System.ComponentModel.DataAnnotations;

/// <summary>Засчитанное прослушивание вошедшего пользователя. Источник «слушателей в месяц» и рекомендаций.</summary>
public class Listen
{
    [Key]
    public int ListenID { get; set; }

    public int UserID { get; set; }

    public int TrackID { get; set; }

    /// <summary>Денормализовано из альбома трека, чтобы считать слушателей исполнителя без JOIN.</summary>
    public int ArtistID { get; set; }

    public string ListenedAt { get; set; } = DbTime.Now();

    /// <summary>Нужен для лимита прослушиваний с одного адреса.</summary>
    public string? IP { get; set; }
}

/// <summary>
/// Прослушивание гостя. Гость — случайный идентификатор, который браузер создаёт и хранит сам
/// и передаёт в заголовке X-Guest-Id.
/// </summary>
public class GuestListen
{
    [Key]
    public int GuestListenID { get; set; }

    public string GuestID { get; set; } = string.Empty;

    public int TrackID { get; set; }

    public int ArtistID { get; set; }

    public string ListenedAt { get; set; } = DbTime.Now();

    public string? IP { get; set; }
}

/// <summary>
/// Гость, который вошёл в аккаунт. После привязки его браузер считается этим пользователем,
/// поэтому один человек не учитывается дважды.
/// </summary>
public class GuestLink
{
    [Key]
    public string GuestID { get; set; } = string.Empty;

    public int UserID { get; set; }

    public string LinkedAt { get; set; } = DbTime.Now();
}

/// <summary>
/// Одноразовый билет на прослушивание: выдаётся при старте трека, без него прослушивание не засчитывается.
/// </summary>
public class PlayTicket
{
    [Key]
    public string TicketID { get; set; } = string.Empty;

    /// <summary>Кому выдан: "u:{UserID}" или "g:{GuestID}".</summary>
    public string Identity { get; set; } = string.Empty;

    public int TrackID { get; set; }

    public string IssuedAt { get; set; } = DbTime.Now();
}

/// <summary>
/// Пропуск: человек сам переключил трек, не дослушав его. Отрицательный сигнал для рекомендаций —
/// такие треки и исполнители поднимаются реже. Засчитывается по тому же билету, что и прослушивание.
/// </summary>
public class Skip
{
    [Key]
    public int SkipID { get; set; }

    /// <summary>Кто пропустил: "u:{UserID}" или "g:{GuestID}" (как у билетов).</summary>
    public string Identity { get; set; } = string.Empty;

    public int TrackID { get; set; }

    public int ArtistID { get; set; }

    /// <summary>Сколько секунд трек успел прозвучать: ранний пропуск — сигнал сильнее.</summary>
    public int Seconds { get; set; }

    public string SkippedAt { get; set; } = DbTime.Now();
}
