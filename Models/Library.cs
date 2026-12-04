using System.ComponentModel.DataAnnotations;

/// <summary>Плейлист пользователя. Состав и порядок — в PlaylistTracks.</summary>
public class Playlist
{
    public const string Public = "Public";
    public const string Private = "Private";

    /// <summary>Скрыт модератором: виден только владельцу и модераторам.</summary>
    public const string Hidden = "Hidden";

    [Key]
    public int PlaylistID { get; set; }

    public string Title { get; set; } = string.Empty;

    public string? Description { get; set; }

    /// <summary>Внешняя ссылка или загруженный файл /covers/…; пусто — обложка берётся у первого трека.</summary>
    public string? CoverUrl { get; set; }

    public string CreatedAt { get; set; } = DbTime.Now();

    public string PrivacyStatus { get; set; } = Public;

    /// <summary>Денормализованное число треков; пересчитывается при каждом изменении состава.</summary>
    public int TrackCount { get; set; }

    public int UserID { get; set; }

    // Модерация: причина и время скрытия, видел ли владелец уведомление
    public string? HideReason { get; set; }

    public string? HiddenAt { get; set; }

    public bool HideSeen { get; set; }

    // Заявка владельца на разблокировку и ответ модератора при отказе
    public string? UnblockRequest { get; set; }

    public string? UnblockRequestAt { get; set; }

    public string? AppealReply { get; set; }
}

/// <summary>Трек в плейлисте; OrderNumber — место в порядке воспроизведения, начиная с 1.</summary>
public class PlaylistTrack
{
    public int PlaylistID { get; set; }

    public int TrackID { get; set; }

    public int OrderNumber { get; set; }
}

// Лайки. AddedAt с миллисекундами: по нему медиатека показывает «последний лайк — первым».

public class Favorite
{
    public int UserID { get; set; }

    public int TrackID { get; set; }

    public string AddedAt { get; set; } = DbTime.NowPrecise();
}

public class PlaylistLike
{
    public int UserID { get; set; }

    public int PlaylistID { get; set; }

    public string AddedAt { get; set; } = DbTime.NowPrecise();
}

public class AlbumLike
{
    public int UserID { get; set; }

    public int AlbumID { get; set; }

    public string AddedAt { get; set; } = DbTime.NowPrecise();
}

public class ArtistLike
{
    public int UserID { get; set; }

    public int ArtistID { get; set; }

    public string AddedAt { get; set; } = DbTime.NowPrecise();
}

/// <summary>
/// «Не рекомендовать» трек: человек убрал его из своих подборок, автопродолжения и радио
/// (Recommender его для него не видит). Найти и включить трек самому по-прежнему можно.
/// </summary>
public class TrackDislike
{
    public int UserID { get; set; }

    public int TrackID { get; set; }

    public string AddedAt { get; set; } = DbTime.NowPrecise();
}

/// <summary>«Не рекомендовать» исполнителя: то же для всех его треков и тех, где он приглашён.</summary>
public class ArtistDislike
{
    public int UserID { get; set; }

    public int ArtistID { get; set; }

    public string AddedAt { get; set; } = DbTime.NowPrecise();
}
