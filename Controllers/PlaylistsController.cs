using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

/// <summary>
/// Плейлисты пользователей: CRUD владельца, лайки, модерация (скрытие, заявки на разблокировку)
/// и одноразовые уведомления владельцу о решениях модератора.
/// </summary>
[ApiController]
[Route("api/playlists")]
public class PlaylistsController(EchoDbContext db, TokenService tokens, IWebHostEnvironment env)
    : EchoControllerBase(db, tokens)
{
    private const int MaxTitleLength = 60;
    private const int MaxDescriptionLength = 300;
    private const int MaxReasonLength = 500;

    // Пределы против засорения базы: живому человеку их не достичь
    private const int MaxPlaylistsPerUser = 200;
    private const int MaxTracksPerPlaylist = 2000;

    // ===== Просмотр =====

    /// <summary>Гость видит публичные, пользователь — ещё и свои, модератор — ещё и скрытые.</summary>
    [HttpGet]
    public async Task<IActionResult> GetPlaylists()
    {
        var me = await CurrentUserAsync();
        var meId = me?.UserID ?? 0;
        var isModerator = me != null && ApiAuth.IsModerator(me);

        var playlists = await Db.Playlists.AsNoTracking()
            .Where(p => p.UserID == meId
                     || p.PrivacyStatus == Playlist.Public
                     || (isModerator && p.PrivacyStatus == Playlist.Hidden))
            .OrderByDescending(p => p.PlaylistID)
            .ToListAsync();

        return Ok(await ToDtosAsync(playlists));
    }

    // ===== Лайки =====

    /// <summary>Понравившиеся плейлисты, которые пользователь сейчас может видеть; последний лайк — первым.</summary>
    [HttpGet("likes")]
    public async Task<IActionResult> GetLikes()
    {
        var me = await CurrentUserAsync();
        if (me == null) return Ok(new List<int>());

        var ids = await (
            from l in Db.PlaylistLikes.AsNoTracking()
            join p in Db.Playlists.AsNoTracking() on l.PlaylistID equals p.PlaylistID
            where l.UserID == me.UserID && p.PrivacyStatus == Playlist.Public
            orderby l.AddedAt descending
            select l.PlaylistID).ToListAsync();

        return Ok(ids);
    }

    [HttpPut("{id:int}/like")]
    public async Task<IActionResult> LikePlaylist(int id)
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы лайкнуть плейлист" });

        var playlist = await Db.Playlists.AsNoTracking().FirstOrDefaultAsync(p => p.PlaylistID == id);
        if (playlist == null || playlist.PrivacyStatus != Playlist.Public)
            return NotFound(new { message = "Плейлист не найден" });
        if (playlist.UserID == me.UserID)
            return BadRequest(new { message = "Это ваш плейлист" });

        if (!await Db.PlaylistLikes.AnyAsync(l => l.UserID == me.UserID && l.PlaylistID == id))
        {
            Db.PlaylistLikes.Add(new PlaylistLike { UserID = me.UserID, PlaylistID = id });
            await Db.SaveChangesAsync();
        }
        return Ok(new { liked = true });
    }

    [HttpDelete("{id:int}/like")]
    public async Task<IActionResult> UnlikePlaylist(int id)
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите в аккаунт" });

        await Db.PlaylistLikes.Where(l => l.UserID == me.UserID && l.PlaylistID == id).ExecuteDeleteAsync();
        return Ok(new { liked = false });
    }

    // ===== Управление своим плейлистом =====

    [HttpPost]
    [EnableRateLimiting(Security.Limits.Create)]
    public async Task<IActionResult> CreatePlaylist([FromBody] SavePlaylistDto dto)
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы создать плейлист" });
        if (await Db.Playlists.CountAsync(p => p.UserID == me.UserID) >= MaxPlaylistsPerUser)
            return BadRequest(new { message = $"Можно создать не больше {MaxPlaylistsPerUser} плейлистов" });

        var title = TextInput.Required(dto.Title);
        if (TitleError(title, "Введите название плейлиста") is { } error)
            return BadRequest(new { message = error });

        var cover = TextInput.Clean(dto.CoverUrl, 500);
        if (CloudUrl.Error(cover, "обложку") is { } coverError)
            return BadRequest(new { message = coverError });

        var playlist = new Playlist
        {
            Title = title,
            Description = TextInput.Clean(dto.Description, MaxDescriptionLength),
            CoverUrl = cover,
            PrivacyStatus = dto.PrivacyStatus == Playlist.Private ? Playlist.Private : Playlist.Public,
            UserID = me.UserID,
            TrackCount = 0
        };

        Db.Playlists.Add(playlist);
        await Db.SaveChangesAsync();
        return Ok(await ToDtoAsync(playlist));
    }

    /// <summary>Частичное изменение: null — поле не меняется.</summary>
    [HttpPut("{id:int}")]
    public async Task<IActionResult> UpdatePlaylist(int id, [FromBody] SavePlaylistDto dto)
    {
        var (playlist, denied) = await GetOwnPlaylistAsync(id);
        if (playlist == null) return denied!;

        if (dto.Title != null)
        {
            var title = dto.Title.Trim();
            if (TitleError(title, "Название не может быть пустым") is { } error)
                return BadRequest(new { message = error });
            playlist.Title = title;
        }

        if (dto.Description != null) playlist.Description = TextInput.Clean(dto.Description, MaxDescriptionLength);

        string? replacedCover = null;
        if (dto.CoverUrl != null)
        {
            // Пустая строка — убрать свою обложку (тогда показывается обложка верхнего трека)
            var cover = TextInput.Clean(dto.CoverUrl, 500);
            if (cover != playlist.CoverUrl)
            {
                if (CloudUrl.Error(cover, "обложку") is { } coverError)
                    return BadRequest(new { message = coverError });
                replacedCover = playlist.CoverUrl;
                playlist.CoverUrl = cover;
            }
        }

        // Скрытый модератором плейлист владелец сам открыть не может
        if (playlist.PrivacyStatus != Playlist.Hidden && dto.PrivacyStatus != null)
            playlist.PrivacyStatus = dto.PrivacyStatus == Playlist.Private ? Playlist.Private : Playlist.Public;

        await Db.SaveChangesAsync();
        LocalFiles.DeleteCover(env, replacedCover);   // старый файл — только после успешного сохранения
        return Ok(await ToDtoAsync(playlist));
    }

    /// <summary>
    /// Своя обложка с устройства: доступа к облаку у пользователя нет, поэтому файл сохраняется на
    /// сервере (wwwroot/covers), а в плейлист записывается его адрес /covers/…. Прежняя загруженная
    /// обложка стирается с диска. Убрать обложку — PUT с coverUrl: "".
    /// </summary>
    [HttpPost("{id:int}/cover")]
    [EnableRateLimiting(Security.Limits.Upload)]
    [RequestSizeLimit(LocalFiles.MaxImageBytes + 1024 * 1024)]   // запас на поля multipart
    public async Task<IActionResult> UploadCover(int id, IFormFile? cover, CancellationToken ct)
    {
        var (playlist, denied) = await GetOwnPlaylistAsync(id);
        if (playlist == null) return denied!;

        if (LocalFiles.ImageFileError(cover) is { } fileError)
            return BadRequest(new { message = fileError });

        // Формат определяется по содержимому файла, а не по типу, который прислал браузер
        var (url, saveError) = await LocalFiles.SaveCoverAsync(env, cover!, ct);
        if (url == null)
            return BadRequest(new { message = saveError });

        var previous = playlist.CoverUrl;
        playlist.CoverUrl = url;
        await Db.SaveChangesAsync(ct);
        LocalFiles.DeleteCover(env, previous);   // старый файл — только после успешного сохранения
        return Ok(await ToDtoAsync(playlist));
    }

    /// <summary>Удалить может владелец; модератор — чужой, но с подтверждением паролем.</summary>
    [HttpDelete("{id:int}")]
    public async Task<IActionResult> DeletePlaylist(int id, [FromBody] PasswordDto? dto = null)
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите, чтобы удалить плейлист" });

        var playlist = await Db.Playlists.FirstOrDefaultAsync(p => p.PlaylistID == id);
        if (playlist == null)
            return NotFound(new { message = "Плейлист не найден" });

        if (playlist.UserID != me.UserID)
        {
            if (!ApiAuth.IsModerator(me))
                return Fail(403, "Нельзя удалить чужой плейлист");
            if (ApiAuth.CheckModPassword(me, dto?.Password) is { } passwordError)
                return Fail(403, passwordError);
        }

        await Db.PlaylistTracks.Where(l => l.PlaylistID == id).ExecuteDeleteAsync();
        await Db.PlaylistLikes.Where(l => l.PlaylistID == id).ExecuteDeleteAsync();
        Db.Playlists.Remove(playlist);
        await Db.SaveChangesAsync();
        LocalFiles.DeleteCover(env, playlist.CoverUrl);

        return Ok(new { message = "Плейлист удалён" });
    }

    // ===== Состав плейлиста =====

    [HttpPost("{id:int}/tracks/{trackId:int}")]
    public async Task<IActionResult> AddTrack(int id, int trackId)
    {
        var (playlist, denied) = await GetOwnPlaylistAsync(id);
        if (playlist == null) return denied!;

        if (!await Db.Tracks.AnyAsync(t => t.TrackID == trackId))
            return NotFound(new { message = "Трек не найден" });

        var links = Db.PlaylistTracks.Where(l => l.PlaylistID == id);
        if (!await links.AnyAsync(l => l.TrackID == trackId))
        {
            var count = await links.CountAsync();
            if (count >= MaxTracksPerPlaylist)
                return BadRequest(new { message = $"В плейлисте может быть не больше {MaxTracksPerPlaylist} треков" });
            var last = await links.MaxAsync(l => (int?)l.OrderNumber) ?? 0;

            Db.PlaylistTracks.Add(new PlaylistTrack { PlaylistID = id, TrackID = trackId, OrderNumber = last + 1 });
            playlist.TrackCount = count + 1;
            await Db.SaveChangesAsync();
        }

        return Ok(await ToDtoAsync(playlist));
    }

    [HttpDelete("{id:int}/tracks/{trackId:int}")]
    public async Task<IActionResult> RemoveTrack(int id, int trackId)
    {
        var (playlist, denied) = await GetOwnPlaylistAsync(id);
        if (playlist == null) return denied!;

        var removed = await Db.PlaylistTracks.Where(l => l.PlaylistID == id && l.TrackID == trackId).ExecuteDeleteAsync();
        if (removed > 0)
        {
            playlist.TrackCount = await Db.PlaylistTracks.CountAsync(l => l.PlaylistID == id);
            await Db.SaveChangesAsync();
        }

        return Ok(await ToDtoAsync(playlist));
    }

    /// <summary>Задаёт состав и порядок целиком (перетаскивание на странице плейлиста).</summary>
    [HttpPut("{id:int}/tracks")]
    public async Task<IActionResult> SetTracks(int id, [FromBody] TrackIdsDto dto)
    {
        var (playlist, denied) = await GetOwnPlaylistAsync(id);
        if (playlist == null) return denied!;

        var requested = (dto.TrackIds ?? new List<int>()).Distinct().ToList();
        if (requested.Count > MaxTracksPerPlaylist)
            return BadRequest(new { message = $"В плейлисте может быть не больше {MaxTracksPerPlaylist} треков" });
        var known = await Db.Tracks
            .Where(t => requested.Contains(t.TrackID))
            .Select(t => t.TrackID)
            .ToListAsync();
        var wanted = requested.Where(known.Contains).ToList();

        var links = await Db.PlaylistTracks.Where(l => l.PlaylistID == id).ToListAsync();
        Db.PlaylistTracks.RemoveRange(links.Where(l => !wanted.Contains(l.TrackID)));

        for (var i = 0; i < wanted.Count; i++)
        {
            var link = links.FirstOrDefault(l => l.TrackID == wanted[i]);
            if (link == null)
                Db.PlaylistTracks.Add(new PlaylistTrack { PlaylistID = id, TrackID = wanted[i], OrderNumber = i + 1 });
            else
                link.OrderNumber = i + 1;
        }

        playlist.TrackCount = wanted.Count;
        await Db.SaveChangesAsync();
        return Ok(await ToDtoAsync(playlist));
    }

    // ===== Модерация =====

    [HttpPost("{id:int}/hide")]
    public async Task<IActionResult> HidePlaylist(int id, [FromBody] ReasonDto? dto = null)
    {
        var (_, denied) = await RequireModeratorAsync();
        if (denied != null) return denied;

        var playlist = await Db.Playlists.FirstOrDefaultAsync(p => p.PlaylistID == id);
        if (playlist == null)
            return NotFound(new { message = "Плейлист не найден" });
        if (playlist.PrivacyStatus == Playlist.Hidden)
            return BadRequest(new { message = "Плейлист уже скрыт" });

        var reason = TextInput.Required(dto?.Reason);
        if (reason.Length == 0)
            return BadRequest(new { message = "Укажите причину скрытия" });

        ClearModerationState(playlist);
        playlist.PrivacyStatus = Playlist.Hidden;
        playlist.HideReason = TextInput.Limit(reason, MaxReasonLength);
        playlist.HiddenAt = DbTime.Now();
        await Db.SaveChangesAsync();

        return Ok(await ToDtoAsync(playlist));
    }

    [HttpPost("{id:int}/unhide")]
    public async Task<IActionResult> UnhidePlaylist(int id)
    {
        var (_, denied) = await RequireModeratorAsync();
        if (denied != null) return denied;

        var playlist = await Db.Playlists.FirstOrDefaultAsync(p => p.PlaylistID == id);
        if (playlist == null)
            return NotFound(new { message = "Плейлист не найден" });

        if (playlist.PrivacyStatus == Playlist.Hidden) playlist.PrivacyStatus = Playlist.Public;
        ClearModerationState(playlist);
        await Db.SaveChangesAsync();

        return Ok(await ToDtoAsync(playlist));
    }

    /// <summary>Отказ по заявке на разблокировку: владелец получит уведомление с пояснением.</summary>
    [HttpPost("{id:int}/appeal/reject")]
    public async Task<IActionResult> RejectAppeal(int id, [FromBody] ReasonDto? dto = null)
    {
        var (_, denied) = await RequireModeratorAsync();
        if (denied != null) return denied;

        var playlist = await Db.Playlists.FirstOrDefaultAsync(p => p.PlaylistID == id);
        if (playlist == null)
            return NotFound(new { message = "Плейлист не найден" });
        if (playlist.PrivacyStatus != Playlist.Hidden || string.IsNullOrEmpty(playlist.UnblockRequest))
            return BadRequest(new { message = "Нет заявки на разблокировку" });

        var reply = TextInput.Required(dto?.Reason);
        if (reply.Length == 0)
            return BadRequest(new { message = "Напишите, почему заявка отклонена" });

        playlist.UnblockRequest = null;
        playlist.UnblockRequestAt = null;
        playlist.AppealReply = TextInput.Limit(reply, MaxReasonLength);
        playlist.HideSeen = false;
        await Db.SaveChangesAsync();

        return Ok(await ToDtoAsync(playlist));
    }

    /// <summary>Владелец просит снять скрытие и описывает, что исправил. Одна активная заявка за раз.</summary>
    [HttpPost("{id:int}/appeal")]
    public async Task<IActionResult> Appeal(int id, [FromBody] ReasonDto? dto = null)
    {
        var (playlist, denied) = await GetOwnPlaylistAsync(id);
        if (playlist == null) return denied!;

        if (playlist.PrivacyStatus != Playlist.Hidden)
            return BadRequest(new { message = "Плейлист не скрыт модератором" });
        if (!string.IsNullOrEmpty(playlist.UnblockRequest))
            return BadRequest(new { message = "Заявка уже отправлена, дождитесь решения модератора" });

        var text = TextInput.Required(dto?.Reason);
        if (text.Length == 0)
            return BadRequest(new { message = "Опишите, что вы исправили" });

        playlist.UnblockRequest = TextInput.Limit(text, MaxReasonLength);
        playlist.UnblockRequestAt = DbTime.Now();
        playlist.AppealReply = null;
        await Db.SaveChangesAsync();

        return Ok(await ToDtoAsync(playlist));
    }

    // ===== Уведомления владельцу =====

    /// <summary>Скрытия и отказы, которые владелец ещё не видел. Показываются один раз, затем подтверждаются через ack.</summary>
    [HttpGet("notices")]
    public async Task<IActionResult> GetNotices()
    {
        var me = await CurrentUserAsync();
        if (me == null) return Ok(new List<object>());

        var notices = await Db.Playlists.AsNoTracking()
            .Where(p => p.UserID == me.UserID && p.PrivacyStatus == Playlist.Hidden && !p.HideSeen)
            .OrderBy(p => p.PlaylistID)
            .Select(p => new { p.PlaylistID, p.Title, Reason = p.HideReason, p.HiddenAt, Reply = p.AppealReply })
            .ToListAsync();

        return Ok(notices);
    }

    [HttpPost("notices/ack")]
    public async Task<IActionResult> AckNotices([FromBody] TrackIdsDto? dto = null)
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return Unauthorized(new { message = "Войдите в аккаунт" });

        // Тот же контракт { trackIds }, что и у состава плейлиста, но здесь это ID плейлистов
        var ids = (dto?.TrackIds ?? new List<int>()).Take(MaxPlaylistsPerUser).ToList();
        var playlists = await Db.Playlists
            .Where(p => p.UserID == me.UserID && ids.Contains(p.PlaylistID))
            .ToListAsync();
        playlists.ForEach(p => p.HideSeen = true);
        await Db.SaveChangesAsync();

        return Ok(new { message = "ok" });
    }

    // ===== Вспомогательное =====

    private static string? TitleError(string title, string emptyMessage) =>
        title.Length == 0 ? emptyMessage
        : title.Length > MaxTitleLength ? $"Название слишком длинное (максимум {MaxTitleLength} символов)"
        : null;

    /// <summary>Сбрасывает причину скрытия, заявку и ответ модератора; владелец снова увидит новое уведомление.</summary>
    private static void ClearModerationState(Playlist p)
    {
        p.HideReason = null;
        p.HiddenAt = null;
        p.HideSeen = false;
        p.UnblockRequest = null;
        p.UnblockRequestAt = null;
        p.AppealReply = null;
    }

    /// <summary>Плейлист текущего пользователя либо готовый ответ 401/403/404.</summary>
    private async Task<(Playlist? Playlist, IActionResult? Error)> GetOwnPlaylistAsync(int id)
    {
        var me = await CurrentUserAsync();
        if (me == null)
            return (null, Unauthorized(new { message = "Войдите, чтобы изменить плейлист" }));

        var playlist = await Db.Playlists.FirstOrDefaultAsync(p => p.PlaylistID == id);
        if (playlist == null)
            return (null, NotFound(new { message = "Плейлист не найден" }));
        if (playlist.UserID != me.UserID)
            return (null, Fail(403, "Это чужой плейлист"));

        return (playlist, null);
    }

    private async Task<object> ToDtoAsync(Playlist playlist) => (await ToDtosAsync([playlist]))[0];

    /// <summary>Плейлисты в формате фронтенда: с именем и аватаром владельца и ID треков в порядке воспроизведения.</summary>
    private async Task<List<object>> ToDtosAsync(List<Playlist> playlists)
    {
        var ids = playlists.Select(p => p.PlaylistID).ToList();
        var userIds = playlists.Select(p => p.UserID).Distinct().ToList();

        var owners = await Db.Users.AsNoTracking()
            .Where(u => userIds.Contains(u.UserID))
            .ToDictionaryAsync(u => u.UserID, u => new { u.Username, u.AvatarUrl });

        var tracksByPlaylist = (await Db.PlaylistTracks.AsNoTracking()
                .Where(l => ids.Contains(l.PlaylistID))
                .OrderBy(l => l.OrderNumber)
                .ToListAsync())
            .ToLookup(l => l.PlaylistID, l => l.TrackID);

        return playlists.Select(p => (object)new
        {
            p.PlaylistID,
            p.Title,
            p.Description,
            p.CoverUrl,
            p.CreatedAt,
            p.PrivacyStatus,
            p.HideReason,
            p.HiddenAt,
            p.UnblockRequest,
            p.UnblockRequestAt,
            p.AppealReply,
            p.UserID,
            Owner = owners.GetValueOrDefault(p.UserID)?.Username ?? "",
            OwnerAvatar = owners.GetValueOrDefault(p.UserID)?.AvatarUrl,   // аватар автора рядом с его именем
            TrackIds = tracksByPlaylist[p.PlaylistID].ToList()
        }).ToList();
    }
}

public record SavePlaylistDto(string? Title, string? Description, string? CoverUrl, string? PrivacyStatus);

public record TrackIdsDto(List<int>? TrackIds);

public record ReasonDto(string? Reason);
