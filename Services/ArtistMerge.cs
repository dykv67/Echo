using Microsoft.EntityFrameworkCore;

/// <summary>
/// Объединение двух исполнителей в одного — когда один и тот же человек оказался в каталоге дважды
/// (например, «9mice» и «9 mice»: сайт заводит исполнителя по имени из поля «При участии»).
/// Всё, что относилось к source, переходит к target: альбомы и треки, участие в чужих треках,
/// прослушивания, лайки и отметки «не рекомендовать»; сам source удаляется.
/// </summary>
public static class ArtistMerge
{
    /// <summary>
    /// Объединяет source в target одной транзакцией. Возвращает адрес аватара source, если он больше
    /// не нужен (target оставил свой) — файл удаляет вызывающий код после успешного сохранения.
    /// </summary>
    public static async Task<string?> MergeAsync(EchoDbContext db, Artist source, Artist target)
    {
        int from = source.ArtistID, to = target.ArtistID;
        string fromName = source.Name, toName = target.Name;

        await using var transaction = await db.Database.BeginTransactionAsync();

        // Альбомы и подписи их треков: «Исполнитель» у трека хранится текстом
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            UPDATE Tracks SET ArtistName = {toName}
            WHERE ArtistName = {fromName} AND AlbumID IN (SELECT AlbumID FROM Albums WHERE ArtistID = {from})
            """);
        await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE Albums SET ArtistID = {to} WHERE ArtistID = {from}");

        // Участие в треках. В одном треке исполнитель бывает один раз: там, где уже есть target,
        // запись source лишняя; и приглашённым в собственном треке target быть не может
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            DELETE FROM TrackArtists
            WHERE ArtistID = {from} AND TrackID IN (SELECT TrackID FROM TrackArtists WHERE ArtistID = {to})
            """);
        await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE TrackArtists SET ArtistID = {to}, Name = {toName} WHERE ArtistID = {from}");
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            DELETE FROM TrackArtists
            WHERE ArtistID = {to} AND TrackID IN (
                SELECT t.TrackID FROM Tracks t JOIN Albums al ON al.AlbumID = t.AlbumID WHERE al.ArtistID = {to})
            """);

        // Статистика прослушиваний
        await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE Listens SET ArtistID = {to} WHERE ArtistID = {from}");
        await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE GuestListens SET ArtistID = {to} WHERE ArtistID = {from}");
        await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE Skips SET ArtistID = {to} WHERE ArtistID = {from}");

        // Лайки и «не рекомендовать»: у кого отметка стояла на обоих, остаётся одна (OR IGNORE), остаток удаляется
        await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE OR IGNORE ArtistLikes SET ArtistID = {to} WHERE ArtistID = {from}");
        await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM ArtistLikes WHERE ArtistID = {from}");
        await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE OR IGNORE ArtistDislikes SET ArtistID = {to} WHERE ArtistID = {from}");
        await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM ArtistDislikes WHERE ArtistID = {from}");

        // Карточка: чего у target не заполнено, берётся у source
        var unusedAvatar = source.AvatarUrl;
        if (string.IsNullOrWhiteSpace(target.AvatarUrl))
        {
            target.AvatarUrl = source.AvatarUrl;
            unusedAvatar = null;
        }
        if (string.IsNullOrWhiteSpace(target.Description)) target.Description = source.Description;
        if (string.IsNullOrWhiteSpace(target.SocialLinks)) target.SocialLinks = source.SocialLinks;

        db.Artists.Remove(source);
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        return unusedAvatar;
    }
}
