using System.ComponentModel.DataAnnotations;

/// <summary>Исполнитель. Альбомы ссылаются на него, треки — через альбом.</summary>
public class Artist
{
    [Key]
    public int ArtistID { get; set; }

    public string Name { get; set; } = string.Empty;

    public string? Description { get; set; }

    /// <summary>Ссылка на картинку в облаке (см. CloudUrl); пусто — без картинки.</summary>
    public string? AvatarUrl { get; set; }

    /// <summary>Кэш для старых клиентов: актуальное значение всегда считается по Listens (см. ListenStats).</summary>
    public int MonthlyListeners { get; set; }

    /// <summary>Ссылки на соцсети одной строкой, через пробел или запятую.</summary>
    public string? SocialLinks { get; set; }
}

/// <summary>Альбом исполнителя. Удаляется вместе с треками (см. CatalogCleanup).</summary>
public class Album
{
    [Key]
    public int AlbumID { get; set; }

    public string Title { get; set; } = string.Empty;

    /// <summary>Дата релиза в формате yyyy-MM-dd.</summary>
    public string? ReleaseDate { get; set; }

    /// <summary>Ссылка на обложку в облаке; у альбомов из прошлых версий — файл /covers/….</summary>
    public string? CoverUrl { get; set; }

    /// <summary>Цвет обложки ("#a,#b"), вычисленный на клиенте; запасной вариант, если картинка не загрузилась.</summary>
    public string? Color { get; set; }

    /// <summary>
    /// Свой цвет альбома ("#rrggbb"), заданный модератором: важнее цвета, подобранного по обложке.
    /// null — цвет по обложке.
    /// </summary>
    public string? CustomColor { get; set; }

    /// <summary>Состояние релиза из первой версии базы; новые альбомы получают "Released".</summary>
    public string? Status { get; set; }

    public int ArtistID { get; set; }

    public Artist? Artist { get; set; }
}

/// <summary>
/// Трек. Аудио лежит в облаке, в базе — только ссылка. Основной исполнитель — исполнитель альбома,
/// приглашённые (feat.) — в TrackArtists.
/// </summary>
public class Track
{
    [Key]
    public int TrackID { get; set; }

    public string Title { get; set; } = string.Empty;

    /// <summary>Длительность в секундах; 0 — неизвестна (её допишет плеер, см. TracksController.ReportDuration).</summary>
    public int Duration { get; set; }

    public string CreatedAt { get; set; } = string.Empty;

    /// <summary>Подпись исполнителя у трека. Хранится текстом, поэтому при переименовании исполнителя обновляется отдельно.</summary>
    public string? ArtistName { get; set; }

    // Сведения для окна «Информация о треке»: автор музыки и слов, лейбл, правообладатель фонограммы

    public string? Author { get; set; }

    public string? Label { get; set; }

    public string? PhonogramSource { get; set; }

    public int? GenreID { get; set; }

    public int? AlbumID { get; set; }

    /// <summary>Ссылка https на аудиофайл в облаке; пусто — трек без аудио (его нельзя включить).</summary>
    public string? AudioUrl { get; set; }

    /// <summary>Число засчитанных прослушиваний (больше 67% длительности, с защитой от накрутки).</summary>
    public int PlayCount { get; set; }

    /// <summary>
    /// Место трека в альбоме. Новый трек встаёт в конец; порядок меняет модератор перетаскиванием
    /// (AlbumsController.SetTrackOrder). У треков из прошлых версий базы — 0: они идут по TrackID.
    /// </summary>
    public int Position { get; set; }

    public Album? Album { get; set; }
}

/// <summary>
/// Приглашённый исполнитель трека (feat.). Position — место в подписи «Основной, Гость 1, Гость 2».
/// ArtistID — исполнитель из каталога; null — пока только имя: такого исполнителя на сайте нет,
/// ссылка появится сама, когда модератор его добавит (см. TrackFeats.LinkAsync).
/// Name хранится всегда, чтобы подпись трека не зависела от того, есть ли исполнитель в каталоге.
/// </summary>
public class TrackArtist
{
    public int TrackID { get; set; }

    public int Position { get; set; }

    public int? ArtistID { get; set; }

    public string Name { get; set; } = string.Empty;
}

/// <summary>Жанр. Создаётся сам, когда модератор впервые указывает его у трека.</summary>
public class Genre
{
    [Key]
    public int GenreID { get; set; }

    public string Name { get; set; } = string.Empty;

    /// <summary>Колонка из первой версии базы; сайтом не используется.</summary>
    public int AlbumCount { get; set; }
}

/// <summary>Трек дня на дату (см. TrackOfDay). Round — номер круга: внутри круга треки не повторяются.</summary>
public class DailyTrack
{
    /// <summary>Дата в формате yyyy-MM-dd.</summary>
    [Key]
    public string Day { get; set; } = string.Empty;

    public int TrackID { get; set; }

    public int Round { get; set; }
}
