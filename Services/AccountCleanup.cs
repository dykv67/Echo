using Microsoft.EntityFrameworkCore;

/// <summary>
/// Удаление аккаунта со всем, что к нему относится: плейлисты, лайки, отметки «не рекомендовать»,
/// прослушивания, отзывы и загруженные файлы. Общее для модератора (удаление нарушителя) и самого
/// пользователя («Удалить аккаунт» в настройках).
/// </summary>
public static class AccountCleanup
{
    /// <summary>
    /// Удаляет пользователя и все его данные одной транзакцией, затем — его файлы на диске
    /// (аватар и обложки плейлистов). Лайки других людей на его плейлисты тоже удаляются.
    /// </summary>
    public static async Task RemoveUserAsync(EchoDbContext db, IWebHostEnvironment env, User user)
    {
        var id = user.UserID;
        var playlists = await db.Playlists.AsNoTracking()
            .Where(p => p.UserID == id)
            .Select(p => new { p.PlaylistID, p.CoverUrl })
            .ToListAsync();
        var playlistIds = playlists.Select(p => p.PlaylistID).ToList();
        var identity = "u:" + id;

        // Всё или ничего: аккаунт не должен остаться удалённым наполовину
        await using var transaction = await db.Database.BeginTransactionAsync();
        await db.PlaylistTracks.Where(l => playlistIds.Contains(l.PlaylistID)).ExecuteDeleteAsync();
        await db.Playlists.Where(p => p.UserID == id).ExecuteDeleteAsync();
        await db.PlaylistLikes.Where(l => l.UserID == id || playlistIds.Contains(l.PlaylistID)).ExecuteDeleteAsync();
        await db.Favorites.Where(f => f.UserID == id).ExecuteDeleteAsync();
        await db.AlbumLikes.Where(l => l.UserID == id).ExecuteDeleteAsync();
        await db.ArtistLikes.Where(l => l.UserID == id).ExecuteDeleteAsync();
        await db.TrackDislikes.Where(d => d.UserID == id).ExecuteDeleteAsync();
        await db.ArtistDislikes.Where(d => d.UserID == id).ExecuteDeleteAsync();
        await db.Listens.Where(l => l.UserID == id).ExecuteDeleteAsync();
        await db.GuestLinks.Where(l => l.UserID == id).ExecuteDeleteAsync();
        await db.PlayTickets.Where(t => t.Identity == identity).ExecuteDeleteAsync();
        await db.Skips.Where(s => s.Identity == identity).ExecuteDeleteAsync();
        await db.Feedback.Where(f => f.UserID == id).ExecuteDeleteAsync();
        // Неиспользованные коды «Забыли пароль?» хранят адрес почты — им тоже не место после удаления
        var emailKey = EmailCodes.Normalize(user.Email);
        await db.EmailCodes.Where(c => c.Email == emailKey).ExecuteDeleteAsync();
        // и обращения «код не пришёл» с этим адресом
        await db.CodeReports.Where(r => r.Email == emailKey).ExecuteDeleteAsync();

        var avatar = user.AvatarUrl;
        db.Users.Remove(user);
        await db.SaveChangesAsync();
        await transaction.CommitAsync();

        // Файлы — только после успешного изменения базы
        LocalFiles.DeleteAvatar(env, avatar);
        playlists.ForEach(p => LocalFiles.DeleteCover(env, p.CoverUrl));
    }
}
