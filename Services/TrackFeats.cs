using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;

/// <summary>
/// Приглашённые исполнители треков (feat.): разбор, проверка, сохранение и связь с каталогом.
///
/// Основной исполнитель трека — исполнитель его альбома: на него записываются прослушивания.
/// Приглашённых у трека до MaxCount, по порядку, и каждый из них — отдельный исполнитель каталога
/// со своей страницей: трек появляется у него в общем списке «Треки», а прослушивания трека
/// идут и в его статистику (ListenStats). Имя, которого в каталоге ещё нет, становится новым
/// исполнителем (без описания и аватара — на сайте вместо аватара обложка его последнего релиза).
/// Исполнитель, который остался ни с чем, убирается сам (RemoveOrphansAsync), чтобы опечатка
/// в «При участии» не оставляла в каталоге пустых страниц.
/// </summary>
public static partial class TrackFeats
{
    /// <summary>Больше приглашённых у одного трека не бывает — защита от мусорного запроса.</summary>
    public const int MaxCount = 10;

    /// <summary>Предел длины имени — с запасом для любого настоящего псевдонима.</summary>
    public const int MaxNameLength = 100;

    /// <summary>
    /// Приглашённый в ответах API: исполнитель каталога и его имя. ArtistID = null бывает только у записей
    /// прошлой версии до первого запуска новой (см. CreateMissingArtists).
    /// </summary>
    public sealed record Feat(int? ArtistID, string Name);

    public static readonly IReadOnlyList<Feat> None = [];

    // ===== Разбор и проверка =====

    /// <summary>
    /// «Название (feat. A, B &amp; C)» → («Название», [A, B, C]). Приписка ищется в конце названия, в круглых
    /// или квадратных скобках: feat, feat., ft., featuring — в любом регистре. Название без приписки
    /// (или из одной только приписки) возвращается как есть, с пустым списком.
    /// </summary>
    public static (string Title, List<string> Names) SplitTitle(string title)
    {
        var match = TitleFeat().Match(title);
        if (!match.Success || match.Index == 0) return (title, new List<string>());

        var names = NameSeparator().Split(match.Groups["names"].Value)
            .Select(CleanName)
            .Where(name => name.Length > 0)
            .ToList();
        if (names.Count == 0) return (title, names);
        return (title[..match.Index].TrimEnd(), names);
    }

    /// <summary>
    /// Имя без лишних пробелов и невидимых символов: иначе «SALUKI» и «SALUKI» с символом нулевой
    /// ширины на конце оказались бы разными исполнителями.
    /// </summary>
    public static string CleanName(string? name)
    {
        var text = Spaces().Replace(name ?? "", " ");
        var visible = text.Where(c => !char.IsControl(c) && CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.Format);
        return new string(visible.ToArray()).Trim();
    }

    /// <summary>Одно и то же имя исполнителя: без учёта регистра, лишних пробелов и невидимых символов.</summary>
    public static bool SameName(string? a, string? b) =>
        string.Equals(CleanName(a), CleanName(b), StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Список приглашённых в том порядке, как его задали: имена очищены, пустые и повторы (регистр
    /// не важен) убраны. Имена основного исполнителя (exclude) тоже убираются — он не бывает «гостем»
    /// в собственном треке.
    /// </summary>
    public static List<string> Normalize(IEnumerable<string?> names, params string?[] exclude)
    {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var name in exclude) seen.Add(CleanName(name));

        var result = new List<string>();
        foreach (var raw in names)
        {
            var name = CleanName(raw);
            if (name.Length > 0 && seen.Add(name)) result.Add(name);
        }
        return result;
    }

    /// <summary>Текст ошибки для модератора или null, если список (после Normalize) можно сохранить.</summary>
    public static string? Error(IReadOnlyList<string> names)
    {
        if (names.Count > MaxCount)
            return $"В поле «При участии» — не больше {MaxCount} исполнителей";
        if (names.Any(name => name.Length > MaxNameLength))
            return $"Имя в поле «При участии» длиннее {MaxNameLength} символов";
        return null;
    }

    // ===== Чтение =====

    /// <summary>Приглашённые всех треков (трек → список по порядку) — для каталога GET /api/tracks.</summary>
    public static async Task<Dictionary<int, IReadOnlyList<Feat>>> AllAsync(EchoDbContext db)
    {
        var rows = await db.TrackArtists.AsNoTracking()
            .OrderBy(f => f.TrackID)
            .ThenBy(f => f.Position)
            .ToListAsync();
        return rows
            .GroupBy(f => f.TrackID)
            .ToDictionary(g => g.Key, g => (IReadOnlyList<Feat>)g.Select(f => new Feat(f.ArtistID, f.Name)).ToList());
    }

    /// <summary>Приглашённые одного трека по порядку.</summary>
    public static async Task<IReadOnlyList<Feat>> OfTrackAsync(EchoDbContext db, int trackId) =>
        await db.TrackArtists.AsNoTracking()
            .Where(f => f.TrackID == trackId)
            .OrderBy(f => f.Position)
            .Select(f => new Feat(f.ArtistID, f.Name))
            .ToListAsync();

    /// <summary>Исполнители из каталога, приглашённые в трек: прослушивание трека засчитывается и им.</summary>
    public static Task<List<int>> LinkedArtistsAsync(EchoDbContext db, int trackId) =>
        db.TrackArtists.AsNoTracking()
            .Where(f => f.TrackID == trackId && f.ArtistID != null)
            .Select(f => f.ArtistID!.Value)
            .Distinct()
            .ToListAsync();

    // ===== Изменение =====

    /// <summary>
    /// Заменяет приглашённых трека списком имён (после Normalize, в том же порядке). Имя из каталога
    /// (регистр не важен) связывается с этим исполнителем и пишется так, как в каталоге; имени, которого
    /// в каталоге нет, заводится новый исполнитель. Кто после замены остался ни с чем — убирается.
    /// </summary>
    public static async Task ReplaceAsync(EchoDbContext db, int trackId, int mainArtistId, IReadOnlyList<string> names)
    {
        var before = await LinkedArtistsAsync(db, trackId);
        await db.TrackArtists.Where(f => f.TrackID == trackId).ExecuteDeleteAsync();

        if (names.Count > 0)
        {
            var catalog = ByName(await CatalogQuery(db).ToListAsync());
            var created = names
                .Where(name => !catalog.ContainsKey(name))
                .Select(name => new Artist { Name = name })
                .ToList();
            if (created.Count > 0)
            {
                db.Artists.AddRange(created);
                await db.SaveChangesAsync();   // у новых исполнителей появились ArtistID
                foreach (var artist in created) catalog[artist.Name] = artist;
            }

            db.TrackArtists.AddRange(Rows(trackId, names, catalog, mainArtistId));
            await db.SaveChangesAsync();
        }

        await RemoveOrphansAsync(db, before);
    }

    /// <summary>
    /// Убирает из каталога исполнителей (из artistIds), которые остались ни с чем: ни альбомов, ни участия
    /// в треках, ни того, что заполнил модератор (аватар, описание, ссылки), ни подписчиков. Так новый
    /// исполнитель из опечатки в «При участии» исчезает вместе с ней, а настоящие страницы остаются.
    /// </summary>
    public static async Task RemoveOrphansAsync(EchoDbContext db, List<int> artistIds)
    {
        if (artistIds.Count == 0) return;

        var orphans = await db.Artists
            .Where(a => artistIds.Contains(a.ArtistID)
                && (a.AvatarUrl ?? "") == ""
                && (a.Description ?? "") == ""
                && (a.SocialLinks ?? "") == ""
                && !db.Albums.Any(al => al.ArtistID == a.ArtistID)
                && !db.TrackArtists.Any(f => f.ArtistID == a.ArtistID)
                && !db.ArtistLikes.Any(l => l.ArtistID == a.ArtistID))
            .Select(a => a.ArtistID)
            .ToListAsync();
        if (orphans.Count == 0) return;

        // Своих прослушиваний у такого исполнителя обычно нет, но записи, которые на него ссылаются, — не оставляем
        await db.Listens.Where(l => orphans.Contains(l.ArtistID)).ExecuteDeleteAsync();
        await db.GuestListens.Where(l => orphans.Contains(l.ArtistID)).ExecuteDeleteAsync();
        await db.Skips.Where(s => orphans.Contains(s.ArtistID)).ExecuteDeleteAsync();
        await db.ArtistDislikes.Where(d => orphans.Contains(d.ArtistID)).ExecuteDeleteAsync();
        await db.Artists.Where(a => orphans.Contains(a.ArtistID)).ExecuteDeleteAsync();
    }

    /// <summary>Исполнитель переименован: подпись у треков, где он приглашён, меняется вместе с ним.</summary>
    public static Task RenameAsync(EchoDbContext db, int artistId, string name) =>
        db.Database.ExecuteSqlInterpolatedAsync($"UPDATE TrackArtists SET Name = {name} WHERE ArtistID = {artistId}");

    /// <summary>Исполнитель удалён из каталога: из чужих треков, где он был приглашён, он уходит вместе с ним.</summary>
    public static Task RemoveArtistAsync(EchoDbContext db, int artistId) =>
        db.TrackArtists.Where(f => f.ArtistID == artistId).ExecuteDeleteAsync();

    /// <summary>Альбом перешёл к другому исполнителю: на треках альбома тот теперь основной и из приглашённых убирается.</summary>
    public static Task RemoveMainArtistAsync(EchoDbContext db, int albumId, int artistId) =>
        db.Database.ExecuteSqlInterpolatedAsync($"""
            DELETE FROM TrackArtists
            WHERE ArtistID = {artistId} AND TrackID IN (SELECT TrackID FROM Tracks WHERE AlbumID = {albumId})
            """);

    // ===== Перенос из названий =====

    /// <summary>
    /// Переносит «(feat. …)» из названий в приглашённых — у треков из прошлых версий сайта и у любого
    /// названия, куда приписку вписали прямо в базе. Вызывается при каждом запуске (DatabaseSchema.Ensure):
    /// когда переносить нечего, это один лёгкий запрос.
    /// </summary>
    public static void MoveFromTitles(EchoDbContext db)
    {
        // Грубый отбор — в SQL (LIKE не различает регистр латиницы), точный — регулярным выражением
        var found = db.Tracks
            .Include(t => t.Album)
            .Where(t => EF.Functions.Like(t.Title, "%feat%") || EF.Functions.Like(t.Title, "%ft.%"))
            .ToList()
            .Select(t => (Track: t, Split: SplitTitle(t.Title)))
            .Where(x => x.Split.Names.Count > 0)
            .ToList();
        if (found.Count == 0) return;

        var artists = CatalogQuery(db).ToList();
        var catalog = ByName(artists);
        var artistNames = artists.ToDictionary(a => a.ArtistID, a => a.Name);

        using var transaction = db.Database.BeginTransaction();
        foreach (var (track, split) in found)
        {
            var mainId = track.Album?.ArtistID ?? 0;
            // Уже записанные приглашённые остаются первыми, имена из названия — за ними
            var existing = db.TrackArtists.AsNoTracking()
                .Where(f => f.TrackID == track.TrackID)
                .OrderBy(f => f.Position)
                .Select(f => f.Name)
                .ToList();
            var names = Normalize(existing.Concat(split.Names), track.ArtistName, artistNames.GetValueOrDefault(mainId))
                .Select(name => name.Length > MaxNameLength ? name[..MaxNameLength] : name)
                .Take(MaxCount)
                .ToList();

            db.TrackArtists.Where(f => f.TrackID == track.TrackID).ExecuteDelete();
            db.TrackArtists.AddRange(Rows(track.TrackID, names, catalog, mainId));
            track.Title = split.Title;
        }
        db.SaveChanges();
        transaction.Commit();
        Console.WriteLine($"[Echo] Приглашённые исполнители перенесены из названий треков: {found.Count}");
    }

    /// <summary>
    /// Каждый приглашённый — исполнитель каталога. Тех, кто записан только именем (так хранила прошлая
    /// версия сайта и так переносит MoveFromTitles), связывает с исполнителем того же имени, а если его
    /// нет — добавляет нового. Вызывается при каждом запуске (DatabaseSchema.Ensure): когда связывать
    /// нечего, это один лёгкий запрос.
    /// </summary>
    public static void CreateMissingArtists(EchoDbContext db)
    {
        var unlinked = db.TrackArtists.Where(f => f.ArtistID == null).ToList();
        if (unlinked.Count == 0) return;

        var catalog = ByName(CatalogQuery(db).ToList());
        var created = 0;
        using var transaction = db.Database.BeginTransaction();
        foreach (var feat in unlinked)
        {
            var name = CleanName(feat.Name);
            if (name.Length == 0 || catalog.ContainsKey(name)) continue;
            var artist = new Artist { Name = name };
            db.Artists.Add(artist);
            catalog[name] = artist;
            created++;
        }
        db.SaveChanges();   // у новых исполнителей появились ArtistID

        foreach (var feat in unlinked)
        {
            if (catalog.GetValueOrDefault(CleanName(feat.Name)) is not { } artist) continue;
            feat.ArtistID = artist.ArtistID;
            feat.Name = artist.Name;
        }
        db.SaveChanges();
        transaction.Commit();
        Console.WriteLine($"[Echo] Приглашённые исполнители связаны с каталогом: {unlinked.Count}, новых исполнителей: {created}");
    }

    // ===== Вспомогательное =====

    /// <summary>Исполнители каталога — только id и имя.</summary>
    private static IQueryable<Artist> CatalogQuery(EchoDbContext db) =>
        db.Artists.AsNoTracking().Select(a => new Artist { ArtistID = a.ArtistID, Name = a.Name });

    /// <summary>Исполнители каталога по имени без учёта регистра; из одинаковых имён — добавленный раньше.</summary>
    private static Dictionary<string, Artist> ByName(IEnumerable<Artist> artists)
    {
        var map = new Dictionary<string, Artist>(StringComparer.OrdinalIgnoreCase);
        foreach (var artist in artists.OrderBy(a => a.ArtistID))
            map.TryAdd(CleanName(artist.Name), artist);
        return map;
    }

    /// <summary>
    /// Записи TrackArtists по списку имён. Имя из каталога — ссылка на исполнителя (и пишется как в
    /// каталоге); основной исполнитель трека и вторая ссылка на того же исполнителя пропускаются.
    /// </summary>
    private static List<TrackArtist> Rows(int trackId, IReadOnlyList<string> names, Dictionary<string, Artist> catalog, int mainArtistId)
    {
        var rows = new List<TrackArtist>();
        var linked = new HashSet<int> { mainArtistId };
        foreach (var name in names)
        {
            var artist = catalog.GetValueOrDefault(name);
            if (artist != null && !linked.Add(artist.ArtistID)) continue;
            rows.Add(new TrackArtist
            {
                TrackID = trackId,
                Position = rows.Count,
                ArtistID = artist?.ArtistID,
                Name = artist?.Name ?? name
            });
        }
        return rows;
    }

    /// <summary>Приписка «(feat. …)» в конце названия; имена — в группе names.</summary>
    [GeneratedRegex(@"\s*[(\[]\s*(?:feat\.?|ft\.|featuring)\s+(?<names>[^)\]]+?)\s*[)\]]\s*$",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex TitleFeat();

    /// <summary>Имена внутри приписки разделяются запятой или « &amp; »: «A, B &amp; C».</summary>
    [GeneratedRegex(@"\s*,\s*|\s+&\s+")]
    private static partial Regex NameSeparator();

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();
}
