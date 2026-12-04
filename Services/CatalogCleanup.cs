using Microsoft.EntityFrameworkCore;

/// <summary>
/// Каскадное удаление каталога. На каскады в базе не полагаемся (часть таблиц создана без внешних ключей),
/// поэтому всё, что ссылается на удаляемые записи, чистится явно.
/// </summary>
public static class CatalogCleanup
{
    /// <summary>
    /// Удаляет треки и всё, что на них ссылается, затем пересчитывает TrackCount у плейлистов.
    /// Приглашённые исполнители, у которых после этого ничего не осталось, уходят из каталога (TrackFeats.RemoveOrphansAsync).
    /// </summary>
    public static async Task RemoveTracksAsync(EchoDbContext db, List<int> trackIds)
    {
        if (trackIds.Count == 0) return;

        var featured = await db.TrackArtists.AsNoTracking()
            .Where(f => trackIds.Contains(f.TrackID) && f.ArtistID != null)
            .Select(f => f.ArtistID!.Value)
            .Distinct()
            .ToListAsync();

        await db.Favorites.Where(f => trackIds.Contains(f.TrackID)).ExecuteDeleteAsync();
        await db.PlaylistTracks.Where(l => trackIds.Contains(l.TrackID)).ExecuteDeleteAsync();
        await db.Listens.Where(l => trackIds.Contains(l.TrackID)).ExecuteDeleteAsync();
        await db.GuestListens.Where(l => trackIds.Contains(l.TrackID)).ExecuteDeleteAsync();
        await db.PlayTickets.Where(t => trackIds.Contains(t.TrackID)).ExecuteDeleteAsync();
        await db.Skips.Where(s => trackIds.Contains(s.TrackID)).ExecuteDeleteAsync();
        await db.TrackDislikes.Where(d => trackIds.Contains(d.TrackID)).ExecuteDeleteAsync();
        await db.TrackArtists.Where(f => trackIds.Contains(f.TrackID)).ExecuteDeleteAsync();
        await db.Tracks.Where(t => trackIds.Contains(t.TrackID)).ExecuteDeleteAsync();

        await db.Database.ExecuteSqlRawAsync("""
            UPDATE Playlists
            SET TrackCount = (SELECT COUNT(*) FROM PlaylistTracks WHERE PlaylistTracks.PlaylistID = Playlists.PlaylistID)
            """);

        await TrackFeats.RemoveOrphansAsync(db, featured);
    }

    /// <summary>
    /// Удаляет альбомы вместе с треками и лайками. Возвращает ссылки на их обложки, чтобы вызывающий
    /// удалил загруженные файлы с диска уже после успешного изменения базы (аудио лежит в облаке).
    /// </summary>
    public static async Task<List<string?>> RemoveAlbumsAsync(EchoDbContext db, List<int> albumIds)
    {
        var covers = await db.Albums.AsNoTracking()
            .Where(a => albumIds.Contains(a.AlbumID))
            .Select(a => a.CoverUrl)
            .ToListAsync();
        var trackIds = await db.Tracks.AsNoTracking()
            .Where(t => t.AlbumID != null && albumIds.Contains(t.AlbumID.Value))
            .Select(t => t.TrackID)
            .ToListAsync();

        await RemoveTracksAsync(db, trackIds);
        await db.AlbumLikes.Where(l => albumIds.Contains(l.AlbumID)).ExecuteDeleteAsync();
        await db.Albums.Where(a => albumIds.Contains(a.AlbumID)).ExecuteDeleteAsync();

        return covers;
    }
}
