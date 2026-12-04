using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

/// <summary>
/// Треки: каталог и «трек дня», учёт прослушиваний и пропусков (с защитой от накрутки),
/// управление каталогом для модератора и скачивание файла через сервер.
/// </summary>
[ApiController]
[Route("api/tracks")]
public class TracksController(EchoDbContext db, TokenService tokens, IConfiguration config)
    : EchoControllerBase(db, tokens)
{
    // Длительность трека от плеера: не больше 6 часов — защита от мусорных значений
    private const int MaxDurationSeconds = 6 * 60 * 60;

    // Аудио треков хранится только в облаке (Cloudinary и т.п.): в базе — абсолютная ссылка http(s).
    // Общий клиент для проксирования скачивания: ходит только на публичные адреса (см. SafeHttp).
    // Один на всё приложение — новый HttpClient на каждый запрос исчерпал бы сокеты.
    private static readonly HttpClient Http = SafeHttp.Create(TimeSpan.FromMinutes(10));

    /// <summary>Больше этого сервер скачивание не проксирует: защита от «бесконечного» файла по ссылке.</summary>
    private const long MaxDownloadBytes = 300L * 1024 * 1024;

    // ===== Каталог =====

    [HttpGet]
    public async Task<IActionResult> GetAllTracks()
    {
        var rows = await (
            from t in Db.Tracks.AsNoTracking()
            join g in Db.Genres.AsNoTracking() on t.GenreID equals (int?)g.GenreID into genres
            from genre in genres.DefaultIfEmpty()
            select new { Track = t, Genre = genre != null ? genre.Name : null }).ToListAsync();
        var feats = await TrackFeats.AllAsync(Db);

        return Ok(rows.Select(r => ToDto(r.Track, r.Genre, feats.GetValueOrDefault(r.Track.TrackID) ?? TrackFeats.None)).ToList());
    }

    /// <summary>Трек дня (одинаковый у всех, без повторов до конца круга — см. TrackOfDay).</summary>
    /// <param name="day">Местная дата пользователя (yyyy-MM-dd) — трек меняется в его полночь.</param>
    [HttpGet("daily")]
    public async Task<IActionResult> GetTrackOfDay([FromQuery] string? day)
    {
        var dayKey = TrackOfDay.NormalizeDay(day);
        return Ok(new { day = dayKey, trackId = await TrackOfDay.GetAsync(Db, dayKey) });
    }

    /// <summary>Расширенная карточка для окна «Информация о треке».</summary>
    [HttpGet("{id:int}/info")]
    public async Task<IActionResult> GetTrackInfo(int id)
    {
        var track = await Db.Tracks.AsNoTracking()
            .Include(t => t.Album)
                .ThenInclude(a => a!.Artist)
            .FirstOrDefaultAsync(t => t.TrackID == id);
        if (track == null)
            return NotFound(new { message = "Трек не найден" });

        return Ok(new
        {
            track.TrackID,
            track.Title,
            ArtistName = track.ArtistName ?? track.Album?.Artist?.Name,
            Feats = await TrackFeats.OfTrackAsync(Db, id),
            Album = track.Album?.Title,
            AlbumReleaseDate = track.Album?.ReleaseDate,
            Genre = await GenreNameAsync(track.GenreID),
            track.Duration,
            track.Author,
            track.Label,
            track.PhonogramSource,
            track.CreatedAt,
            HasAudio = !string.IsNullOrWhiteSpace(track.AudioUrl),
            track.PlayCount,
            FavoritesCount = await Db.Favorites.CountAsync(f => f.TrackID == id),
            PlaylistsCount = await Db.PlaylistTracks.CountAsync(l => l.TrackID == id)
        });
    }

    // ===== Прослушивания =====
    //
    // Засчитываются и пользователи, и гости (гость — идентификатор из X-Guest-Id; гость, входивший в аккаунт,
    // считается этим пользователем, см. GuestIdentity). Защита от накрутки:
    //   1. при старте трека клиент получает одноразовый билет (POST {id}/play);
    //   2. прослушивание (POST {id}/listen) принимается только по билету этого слушателя на этот трек
    //      и только когда по часам сервера прошла заметная часть трека;
    //   3. за последние 10 минут один слушатель и один IP не могут «наслушать» больше, чем прошло времени.

    [HttpPost("{id:int}/play")]
    [EnableRateLimiting(Security.Limits.Listen)]
    public async Task<IActionResult> StartPlay(int id)
    {
        var listener = await ResolveListenerAsync();
        if (listener.Error != null) return listener.Error;

        if (!await Db.Tracks.AnyAsync(t => t.TrackID == id))
            return NotFound(new { message = "Трек не найден" });

        // Билеты живут 12 часов; у одного слушателя храним не больше 100 неиспользованных
        var identity = listener.Identity;
        var expired = DbTime.Stamp(DateTime.UtcNow.AddHours(-12));
        await Db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM PlayTickets WHERE IssuedAt < {expired}");
        await Db.Database.ExecuteSqlInterpolatedAsync($"""
            DELETE FROM PlayTickets
            WHERE Identity = {identity}
              AND TicketID NOT IN (SELECT TicketID FROM PlayTickets WHERE Identity = {identity} ORDER BY IssuedAt DESC LIMIT 100)
            """);

        var ticket = new PlayTicket
        {
            TicketID = Guid.NewGuid().ToString("N"),
            Identity = identity,
            TrackID = id,
            IssuedAt = DbTime.Now()
        };
        Db.PlayTickets.Add(ticket);
        await Db.SaveChangesAsync();

        return Ok(new { ticket = ticket.TicketID });
    }

    /// <summary>Клиент вызывает, когда прослушано больше 67% трека.</summary>
    [HttpPost("{id:int}/listen")]
    [EnableRateLimiting(Security.Limits.Listen)]
    public async Task<IActionResult> RegisterListen(int id, [FromBody] ListenDto dto)
    {
        var listener = await ResolveListenerAsync();
        if (listener.Error != null) return listener.Error;

        var track = await Db.Tracks.AsNoTracking()
            .Include(t => t.Album)
            .FirstOrDefaultAsync(t => t.TrackID == id);
        if (track == null)
            return NotFound(new { message = "Трек не найден" });

        var artistId = track.Album?.ArtistID ?? 0;
        var now = DateTime.UtcNow;

        // 1. Билет выдан этому слушателю на этот трек
        var ticketId = TextInput.Required(dto.Ticket);
        var ticket = ticketId.Length == 0
            ? null
            : await Db.PlayTickets.AsNoTracking().FirstOrDefaultAsync(t => t.TicketID == ticketId);
        if (ticket == null || ticket.Identity != listener.Identity || ticket.TrackID != id)
            return BadRequest(new { message = "Прослушивание не подтверждено" });

        // 2. С выдачи билета прошла заметная часть трека
        var duration = ListenGuard.Effective(track.Duration);
        var elapsed = (now - (DbTime.TryParse(ticket.IssuedAt, out var issued) ? issued : DateTime.MinValue)).TotalSeconds;
        if (elapsed < duration * ListenGuard.MinShare)
            return await NotCountedAsync(track, artistId, "early");

        // 3. Лимиты за окно: на слушателя и на IP-адрес
        var cutoff = DbTime.Stamp(now.AddSeconds(-ListenGuard.WindowSeconds));
        var byListener = listener.User != null
            ? await ListenGuard.SecondsByUserAsync(Db, listener.User.UserID, cutoff)
            : await ListenGuard.SecondsByGuestAsync(Db, listener.GuestId!, cutoff);
        if (ExceedsBudget(byListener, duration, ListenGuard.PersonFactor))
            return await NotCountedAsync(track, artistId, "limit");

        var ip = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "";
        var ipFactor = config.GetValue<double?>("Listens:IpBudgetFactor") ?? 6.0;   // 0 отключает лимит по IP
        if (ipFactor > 0 && ip.Length > 0)
        {
            var byIp = await ListenGuard.SecondsByIpAsync(Db, ip, cutoff);
            if (ExceedsBudget(byIp, duration, ipFactor))
                return await NotCountedAsync(track, artistId, "limit");
        }

        // Билет забираем одной командой: из двух одновременных запросов засчитается только один
        var taken = await Db.PlayTickets.Where(t => t.TicketID == ticketId).ExecuteDeleteAsync();
        if (taken == 0)
            return BadRequest(new { message = "Этот билет уже использован" });

        if (listener.User != null)
            Db.Listens.Add(new Listen { UserID = listener.User.UserID, TrackID = id, ArtistID = artistId, ListenedAt = DbTime.Stamp(now), IP = ip });
        else
            Db.GuestListens.Add(new GuestListen { GuestID = listener.GuestId!, TrackID = id, ArtistID = artistId, ListenedAt = DbTime.Stamp(now), IP = ip });
        await Db.SaveChangesAsync();

        // Инкремент в SQL, а не через сущность: параллельные прослушивания не затрут друг друга
        await Db.Database.ExecuteSqlInterpolatedAsync($"UPDATE Tracks SET PlayCount = PlayCount + 1 WHERE TrackID = {id}");
        var plays = await Db.Tracks.AsNoTracking().Where(t => t.TrackID == id).Select(t => t.PlayCount).FirstAsync();

        var listeners = 0;
        if (artistId > 0)
        {
            listeners = await ListenStats.MonthlyAsync(Db, artistId);
            await Db.Database.ExecuteSqlInterpolatedAsync($"UPDATE Artists SET MonthlyListeners = {listeners} WHERE ArtistID = {artistId}");
        }

        // Прослушивание идёт и в статистику приглашённых исполнителей из каталога (см. ListenStats)
        var featured = new List<object>();
        foreach (var featId in await TrackFeats.LinkedArtistsAsync(Db, id))
        {
            if (featId == artistId) continue;
            var featListeners = await ListenStats.MonthlyAsync(Db, featId);
            await Db.Database.ExecuteSqlInterpolatedAsync($"UPDATE Artists SET MonthlyListeners = {featListeners} WHERE ArtistID = {featId}");
            featured.Add(new { artistId = featId, monthlyListeners = featListeners });
        }

        // Старше срока хранения — подчищаем (см. ListenStats.KeepDays)
        var stale = DbTime.Stamp(now.AddDays(-ListenStats.KeepDays));
        await Db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM Listens WHERE ListenedAt < {stale}");
        await Db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM GuestListens WHERE ListenedAt < {stale}");

        return Ok(new { counted = true, playCount = plays, artistId, monthlyListeners = listeners, featured });
    }

    /// <summary>
    /// Клиент сообщает, что человек сам переключил трек, не дослушав. Нужен тот же билет, что и для
    /// прослушивания: без запущенного трека пропуск не записать. Билет при этом гасится.
    /// </summary>
    [HttpPost("{id:int}/skip")]
    [EnableRateLimiting(Security.Limits.Listen)]
    public async Task<IActionResult> RegisterSkip(int id, [FromBody] SkipDto dto)
    {
        var listener = await ResolveListenerAsync();
        if (listener.Error != null) return listener.Error;

        var ticketId = TextInput.Required(dto.Ticket);
        var taken = ticketId.Length == 0
            ? 0
            : await Db.PlayTickets.Where(t => t.TicketID == ticketId && t.Identity == listener.Identity && t.TrackID == id).ExecuteDeleteAsync();
        if (taken == 0)
            return Ok(new { counted = false });   // билета нет — молча: учёт пропусков не должен мешать плееру

        var artistId = await (
            from t in Db.Tracks.AsNoTracking()
            join a in Db.Albums.AsNoTracking() on t.AlbumID equals (int?)a.AlbumID
            where t.TrackID == id
            select a.ArtistID).FirstOrDefaultAsync();

        var now = DateTime.UtcNow;
        Db.Skips.Add(new Skip
        {
            Identity = listener.Identity,
            TrackID = id,
            ArtistID = artistId,
            Seconds = Math.Clamp(dto.Seconds, 0, MaxDurationSeconds),
            SkippedAt = DbTime.Stamp(now)
        });
        await Db.SaveChangesAsync();

        var stale = DbTime.Stamp(now.AddDays(-ListenStats.KeepDays));
        await Db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM Skips WHERE SkippedAt < {stale}");
        return Ok(new { counted = true });
    }

    // ===== Управление каталогом (модератор) =====

    [HttpPost]
    public async Task<IActionResult> CreateTrack([FromBody] TrackSaveDto dto)
    {
        var (_, denied) = await RequireModeratorAsync();
        if (denied != null) return denied;

        // «(feat. …)», вписанное в название, переезжает в приглашённых
        var (title, titleFeats) = TrackFeats.SplitTitle(TextInput.Required(dto.Title));
        if (title.Length == 0)
            return BadRequest(new { message = "Укажите название трека" });
        if (dto.AlbumID == null)
            return BadRequest(new { message = "Выберите альбом" });

        var audioUrl = TextInput.Clean(dto.AudioUrl);
        if (audioUrl == null)
            return BadRequest(new { message = "Укажите ссылку на аудио в облаке" });
        if (CloudUrl.Error(audioUrl, "аудио") is { } audioError)
            return BadRequest(new { message = audioError });

        var album = await Db.Albums.FirstOrDefaultAsync(a => a.AlbumID == dto.AlbumID.Value);
        if (album == null)
            return BadRequest(new { message = "Альбом не найден" });

        // Без явной подписи трек подписывается именем исполнителя альбома
        var mainName = await Db.Artists.Where(a => a.ArtistID == album.ArtistID).Select(a => a.Name).FirstOrDefaultAsync() ?? "";
        var artistName = TextInput.Required(dto.ArtistName);
        if (artistName.Length == 0)
            artistName = mainName;

        var feats = TrackFeats.Normalize((dto.Feats ?? Array.Empty<string?>()).Concat(titleFeats), artistName, mainName);
        if (TrackFeats.Error(feats) is { } featsError)
            return BadRequest(new { message = featsError });

        var track = new Track
        {
            Title = title,
            Duration = dto.Duration is > 0 ? dto.Duration.Value : 0,
            CreatedAt = DbTime.Now(),
            ArtistName = artistName,
            Author = TextInput.Clean(dto.Author),
            Label = TextInput.Clean(dto.Label),
            PhonogramSource = TextInput.Clean(dto.PhonogramSource),
            GenreID = await ResolveGenreAsync(dto.Genre),
            AlbumID = album.AlbumID,
            AudioUrl = audioUrl,
            Position = await NextPositionAsync(album.AlbumID)
        };

        // Трек и его приглашённые сохраняются вместе или не сохраняются вовсе
        await using var transaction = await Db.Database.BeginTransactionAsync();
        Db.Tracks.Add(track);
        await Db.SaveChangesAsync();
        await TrackFeats.ReplaceAsync(Db, track.TrackID, album.ArtistID, feats);
        await transaction.CommitAsync();
        return Ok(await ToDtoAsync(track));
    }

    /// <summary>
    /// Длительность, которую узнал плеер. Браузер не всегда может определить её при добавлении трека
    /// (например, у OGG без длительности в заголовке) — тогда в базе 0, и первое же воспроизведение
    /// её дописывает. Уже известную длительность так поменять нельзя — только модератор через PUT.
    /// </summary>
    [HttpPost("{id:int}/duration")]
    [EnableRateLimiting(Security.Limits.Listen)]
    public async Task<IActionResult> ReportDuration(int id, [FromBody] DurationDto dto)
    {
        if (dto.Duration is not (> 0 and <= MaxDurationSeconds))
            return BadRequest(new { message = "Некорректная длительность" });

        var track = await Db.Tracks.FirstOrDefaultAsync(t => t.TrackID == id);
        if (track == null)
            return NotFound(new { message = "Трек не найден" });
        if (track.Duration > 0)
            return Ok(new { track.Duration, updated = false });

        track.Duration = dto.Duration;
        await Db.SaveChangesAsync();
        return Ok(new { track.Duration, updated = true });
    }

    /// <summary>
    /// Частичное изменение: null — поле не меняется; пустая строка в Genre убирает жанр, пустой
    /// список Feats — приглашённых.
    /// </summary>
    [HttpPut("{id:int}")]
    public async Task<IActionResult> UpdateTrack(int id, [FromBody] TrackSaveDto dto)
    {
        var (_, denied) = await RequireModeratorAsync();
        if (denied != null) return denied;

        var track = await Db.Tracks.FirstOrDefaultAsync(t => t.TrackID == id);
        if (track == null)
            return NotFound(new { message = "Трек не найден" });

        var titleFeats = new List<string>();
        if (dto.Title != null)
        {
            var split = TrackFeats.SplitTitle(dto.Title.Trim());
            if (split.Title.Length == 0)
                return BadRequest(new { message = "Название не может быть пустым" });
            track.Title = split.Title;
            titleFeats = split.Names;
        }

        if (dto.Genre != null) track.GenreID = await ResolveGenreAsync(dto.Genre);

        var albumChanged = false;
        if (dto.AlbumID != null)
        {
            if (!await Db.Albums.AnyAsync(a => a.AlbumID == dto.AlbumID.Value))
                return BadRequest(new { message = "Альбом не найден" });
            albumChanged = track.AlbumID != dto.AlbumID.Value;
            track.AlbumID = dto.AlbumID.Value;
            if (albumChanged) track.Position = await NextPositionAsync(dto.AlbumID.Value);   // в новом альбоме — в конец
        }

        if (dto.ArtistName != null) track.ArtistName = dto.ArtistName.Trim();
        if (dto.Author != null) track.Author = TextInput.Clean(dto.Author);
        if (dto.Label != null) track.Label = TextInput.Clean(dto.Label);
        if (dto.PhonogramSource != null) track.PhonogramSource = TextInput.Clean(dto.PhonogramSource);
        if (dto.Duration is > 0) track.Duration = dto.Duration.Value;

        if (dto.AudioUrl != null)
        {
            var url = TextInput.Clean(dto.AudioUrl);
            if (CloudUrl.Error(url, "аудио") is { } audioError)
                return BadRequest(new { message = audioError });
            track.AudioUrl = url;
        }

        // Приглашённые пересобираются, если пришёл новый список, в название вписали «(feat. …)»
        // или трек перешёл к другому исполнителю (тот мог стоять среди приглашённых)
        List<string>? feats = null;
        var mainId = 0;
        if (dto.Feats != null || titleFeats.Count > 0 || albumChanged)
        {
            mainId = await Db.Albums.Where(a => a.AlbumID == track.AlbumID).Select(a => a.ArtistID).FirstOrDefaultAsync();
            var mainName = await Db.Artists.Where(a => a.ArtistID == mainId).Select(a => a.Name).FirstOrDefaultAsync();
            var current = dto.Feats ?? (await TrackFeats.OfTrackAsync(Db, id)).Select(f => f.Name).ToList();
            feats = TrackFeats.Normalize(current.Concat(titleFeats), track.ArtistName, mainName);
            if (TrackFeats.Error(feats) is { } featsError)
                return BadRequest(new { message = featsError });
        }

        await using var transaction = await Db.Database.BeginTransactionAsync();
        await Db.SaveChangesAsync();
        if (feats != null) await TrackFeats.ReplaceAsync(Db, id, mainId, feats);
        await transaction.CommitAsync();
        return Ok(await ToDtoAsync(track));
    }

    [HttpDelete("{id:int}")]
    public async Task<IActionResult> DeleteTrack(int id, [FromBody] PasswordDto? dto = null)
    {
        var (_, denied) = await RequireModeratorAsync(dto?.Password);
        if (denied != null) return denied;

        if (!await Db.Tracks.AnyAsync(t => t.TrackID == id))
            return NotFound(new { message = "Трек не найден" });

        // Сам файл остаётся в облаке: удалять его там — решение модератора
        await CatalogCleanup.RemoveTracksAsync(Db, [id]);

        return Ok(new { message = "Трек удалён" });
    }

    // ===== Скачивание =====

    /// <summary>
    /// Сервер сам забирает файл из облака и отдаёт его вложением: так браузер не упирается в CORS
    /// хранилища и получает нормальное имя файла. Файл идёт потоком, без буферизации в памяти.
    /// </summary>
    [HttpGet("{id:int}/download")]
    [EnableRateLimiting(Security.Limits.Download)]
    public async Task<IActionResult> Download(int id)
    {
        if (await CurrentUserAsync() == null)
            return Unauthorized(new { message = "Скачивание доступно после входа" });

        var track = await Db.Tracks.AsNoTracking().FirstOrDefaultAsync(t => t.TrackID == id);
        if (track == null)
            return NotFound(new { message = "Трек не найден" });

        var url = track.AudioUrl?.Trim();
        if (string.IsNullOrEmpty(url))
            return NotFound(new { message = "У трека нет аудиофайла" });

        if (!CloudUrl.TryParseAny(url, out var uri))
            return BadRequest(new { message = "Некорректная ссылка на аудио" });
        var fileName = BuildFileName(track, await TrackFeats.OfTrackAsync(Db, id), url);

        // Ответ хранилища не закрываем здесь: его тело уходит клиенту потоком (см. RegisterForDispose ниже)
        using var request = new HttpRequestMessage(HttpMethod.Get, uri);
        HttpResponseMessage upstream;
        try
        {
            upstream = await Http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, HttpContext.RequestAborted);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException)
        {
            return Fail(502, "Не удалось получить аудиофайл с хранилища");
        }

        if (!upstream.IsSuccessStatusCode)
        {
            upstream.Dispose();
            return Fail(502, "Хранилище вернуло ошибку " + (int)upstream.StatusCode);
        }

        Response.RegisterForDispose(upstream);
        if (upstream.Content.Headers.ContentLength is { } length)
        {
            if (length > MaxDownloadBytes)
                return Fail(502, "Файл в хранилище слишком большой для скачивания");
            Response.ContentLength = length;   // для индикатора прогресса на клиенте
        }

        // Тип отдаём только «аудио» или «просто файл»: если по ссылке окажется HTML,
        // браузер не должен открыть его как страницу нашего сайта
        var upstreamType = upstream.Content.Headers.ContentType?.MediaType ?? "";
        var contentType = upstreamType.StartsWith("audio/", StringComparison.OrdinalIgnoreCase) ? upstreamType : "application/octet-stream";

        var stream = await upstream.Content.ReadAsStreamAsync(HttpContext.RequestAborted);
        return File(stream, contentType, fileName);
    }

    /// <summary>«Исполнитель - Название (feat. Гость).расширение» без символов, запрещённых в именах файлов.</summary>
    private static string BuildFileName(Track track, IReadOnlyList<TrackFeats.Feat> feats, string url)
    {
        var ext = Path.GetExtension(url.Split('?', '#')[0]);
        if (string.IsNullOrEmpty(ext) || ext.Length > 6) ext = ".mp3";

        var title = feats.Count == 0 ? track.Title : $"{track.Title} (feat. {string.Join(", ", feats.Select(f => f.Name))})";
        var name = string.IsNullOrWhiteSpace(track.ArtistName) ? title : track.ArtistName + " - " + title;
        foreach (var bad in Path.GetInvalidFileNameChars())
            name = name.Replace(bad, ' ');
        name = name.Trim();

        return (name.Length == 0 ? "track" : name) + ext;
    }

    // ===== Вспомогательное =====

    private sealed record Listener(User? User, string? GuestId, string Identity, IActionResult? Error = null);

    /// <summary>Пользователь по токену; иначе гость по X-Guest-Id (или аккаунт, к которому гость привязан).</summary>
    private async Task<Listener> ResolveListenerAsync()
    {
        var id = await GuestIdentity.ResolveAsync(Db, await CurrentUserAsync(), Request);
        return id == null
            ? new Listener(null, null, "", BadRequest(new { message = "Не удалось определить слушателя" }))
            : new Listener(id.User, id.GuestId, id.Identity);
    }

    /// <summary>Не уложится ли новое прослушивание в «бюджет» времени окна.</summary>
    private static bool ExceedsBudget(double listenedSeconds, double duration, double factor) =>
        (listenedSeconds + duration) * ListenGuard.MinShare > ListenGuard.WindowSeconds * factor;

    /// <summary>«Не засчитано» с текущими числами — клиент всё равно обновляет счётчики на экране.</summary>
    private async Task<IActionResult> NotCountedAsync(Track track, int artistId, string reason)
    {
        var listeners = artistId > 0 ? await ListenStats.MonthlyAsync(Db, artistId) : 0;
        return Ok(new { counted = false, reason, playCount = track.PlayCount, artistId, monthlyListeners = listeners });
    }

    private async Task<string?> GenreNameAsync(int? genreId) =>
        genreId == null
            ? null
            : await Db.Genres.Where(g => g.GenreID == genreId).Select(g => g.Name).FirstOrDefaultAsync();

    /// <summary>
    /// Жанр по названию без учёта регистра; новый создаётся на лету. Пустое название — «без жанра».
    /// Сравниваем в памяти, а не через lower() в SQL: SQLite меняет регистр только у латиницы,
    /// и «Рок» с «рок» стали бы двумя разными жанрами. Жанров немного — загрузить их дёшево.
    /// </summary>
    private async Task<int?> ResolveGenreAsync(string? name)
    {
        var trimmed = TextInput.Required(name);
        if (trimmed.Length == 0) return null;

        var genres = await Db.Genres.AsNoTracking().Select(g => new { g.GenreID, g.Name }).ToListAsync();
        var existing = genres.FirstOrDefault(g => string.Equals(g.Name, trimmed, StringComparison.OrdinalIgnoreCase));
        if (existing != null) return existing.GenreID;

        var genre = new Genre { Name = trimmed };
        Db.Genres.Add(genre);
        await Db.SaveChangesAsync();
        return genre.GenreID;
    }

    /// <summary>Трек в том же виде, что и в каталоге (GET /api/tracks).</summary>
    private async Task<object> ToDtoAsync(Track t) =>
        ToDto(t, await GenreNameAsync(t.GenreID), await TrackFeats.OfTrackAsync(Db, t.TrackID));

    /// <summary>Место для трека в конце альбома (см. Track.Position).</summary>
    private async Task<int> NextPositionAsync(int albumId) =>
        (await Db.Tracks.Where(t => t.AlbumID == albumId).MaxAsync(t => (int?)t.Position) ?? 0) + 1;

    /// <summary>Трек для клиента: поля из базы, название жанра и приглашённые исполнители по порядку.</summary>
    private static object ToDto(Track t, string? genre, IReadOnlyList<TrackFeats.Feat> feats) => new
    {
        t.TrackID,
        t.Title,
        t.Duration,
        t.CreatedAt,
        t.ArtistName,
        Feats = feats,
        t.Author,
        t.Label,
        t.PhonogramSource,
        t.GenreID,
        Genre = genre,
        t.AlbumID,
        t.Position,
        t.AudioUrl,
        t.PlayCount
    };
}

/// <summary>Трек из формы модератора. Feats — имена приглашённых исполнителей по порядку (см. TrackFeats).</summary>
public record TrackSaveDto(
    string? Title,
    int? AlbumID,
    string? ArtistName,
    string? Genre,
    string? AudioUrl,
    int? Duration,
    string? Author,
    string? Label,
    string? PhonogramSource,
    IReadOnlyList<string?>? Feats = null);

public record ListenDto(string? Ticket);

/// <summary>Пропуск: билет запуска и сколько секунд трек прозвучал.</summary>
public record SkipDto(string? Ticket, int Seconds);

public record DurationDto(int Duration);
