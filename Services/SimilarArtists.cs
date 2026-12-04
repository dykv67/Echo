/// <summary>
/// «Похожие исполнители» для страницы исполнителя. Похожесть складывается из трёх частей:
///   • общие слушатели (прослушивания за полгода, избранное, плейлисты) — как в рекомендациях;
///   • общие жанры — работает и там, где слушателей пока мало;
///   • совместные треки (feat.) — исполнители, которые записываются вместе.
/// Исполнителю принадлежат и его треки, и те, где он приглашён. Запрос только читает базу.
/// </summary>
public static class SimilarArtists
{
    /// <summary>Больше за один запрос не отдаём.</summary>
    public const int MaxCount = 12;

    private const int HistoryDays = 180;
    private const double Shrinkage = 2;          // сжатие похожести пар с малым числом общих слушателей
    private const double ListenersWeight = 0.5;
    private const double GenresWeight = 0.3;
    private const double FeatsWeight = 0.2;
    private const int FeatsForFullScore = 2;     // столько совместных треков дают части «feat.» полный вес
    private const double MinScore = 0.05;        // слабее — не «похожий», а случайное совпадение

    /// <summary>A — пары «трек — исполнитель»: основной исполнитель и приглашённые из каталога.</summary>
    private const string TrackArtistsCte = """
        WITH A AS (
            SELECT t.TrackID, al.ArtistID, t.GenreID FROM Tracks t JOIN Albums al ON al.AlbumID = t.AlbumID
            UNION
            SELECT f.TrackID, f.ArtistID, t.GenreID FROM TrackArtists f JOIN Tracks t ON t.TrackID = f.TrackID
            WHERE f.ArtistID IS NOT NULL)
        """;

    /// <summary>ID похожих исполнителей, самые похожие — первыми; пусто, если исполнителя нет или похожих не нашлось.</summary>
    public static async Task<List<int>> ForAsync(EchoDbContext db, int artistId, int count)
    {
        var tracks = new Dictionary<int, HashSet<int>>();              // исполнитель → его треки
        var genres = new Dictionary<int, Dictionary<int, double>>();   // исполнитель → жанр → число треков
        var people = new Dictionary<int, HashSet<string>>();           // исполнитель → кто его слушает

        var args = new Dictionary<string, object> { ["$since"] = DbTime.Stamp(DateTime.UtcNow.AddDays(-HistoryDays)) };
        await RawSql.UseAsync(db, args, async q =>
        {
            foreach (var (artist, track, genre) in await q.RowsAsync(
                TrackArtistsCte + " SELECT ArtistID, TrackID, COALESCE(GenreID, 0) FROM A",
                r => ((int)RawSql.Long(r, 0), (int)RawSql.Long(r, 1), (int)RawSql.Long(r, 2))))
            {
                SetOf(tracks, artist).Add(track);
                if (genre == 0) continue;
                if (!genres.TryGetValue(artist, out var counts)) genres[artist] = counts = new Dictionary<int, double>();
                counts[genre] = counts.GetValueOrDefault(genre) + 1;
            }

            foreach (var (artist, person) in await q.RowsAsync(TrackArtistsCte + """
                , P AS (
                    SELECT 'u' || UserID AS who, TrackID FROM Listens WHERE ListenedAt >= $since
                    UNION
                    SELECT 'g' || GuestID, TrackID FROM GuestListens WHERE ListenedAt >= $since
                    UNION
                    SELECT 'u' || UserID, TrackID FROM Favorites
                    UNION
                    SELECT 'u' || p.UserID, pt.TrackID FROM PlaylistTracks pt JOIN Playlists p ON p.PlaylistID = pt.PlaylistID)
                SELECT DISTINCT A.ArtistID, P.who FROM P JOIN A ON A.TrackID = P.TrackID
                """, r => ((int)RawSql.Long(r, 0), RawSql.Text(r, 1))))
                SetOf(people, artist).Add(person);
            return 0;
        });

        if (!tracks.TryGetValue(artistId, out var ownTracks)) return new List<int>();
        var ownPeople = people.GetValueOrDefault(artistId);
        var ownGenres = genres.GetValueOrDefault(artistId);

        return tracks.Keys
            .Where(other => other != artistId)
            .Select(other =>
            {
                var together = ownTracks.Count(tracks[other].Contains);
                var score = ListenersWeight * ByListeners(ownPeople, people.GetValueOrDefault(other))
                          + GenresWeight * Cosine(ownGenres, genres.GetValueOrDefault(other))
                          + FeatsWeight * Math.Min(1.0, together / (double)FeatsForFullScore);
                return (Id: other, Score: score, Fans: people.GetValueOrDefault(other)?.Count ?? 0);
            })
            .Where(x => x.Score >= MinScore)
            .OrderByDescending(x => x.Score)
            .ThenByDescending(x => x.Fans)
            .ThenBy(x => x.Id)
            .Take(Math.Clamp(count, 1, MaxCount))
            .Select(x => x.Id)
            .ToList();
    }

    /// <summary>Доля общих слушателей (косинус множеств) со сжатием: один общий слушатель — ещё не сходство.</summary>
    private static double ByListeners(HashSet<string>? a, HashSet<string>? b)
    {
        if (a == null || b == null || a.Count == 0 || b.Count == 0) return 0;
        var common = a.Count < b.Count ? a.Count(b.Contains) : b.Count(a.Contains);
        if (common == 0) return 0;
        return common / Math.Sqrt(a.Count * (double)b.Count) * common / (common + Shrinkage);
    }

    /// <summary>Косинус между распределениями треков по жанрам.</summary>
    private static double Cosine(Dictionary<int, double>? a, Dictionary<int, double>? b)
    {
        if (a == null || b == null) return 0;
        var dot = a.Sum(p => p.Value * b.GetValueOrDefault(p.Key));
        var norm = Math.Sqrt(a.Values.Sum(v => v * v)) * Math.Sqrt(b.Values.Sum(v => v * v));
        return norm > 0 ? dot / norm : 0;
    }

    private static HashSet<T> SetOf<T>(Dictionary<int, HashSet<T>> map, int key)
    {
        if (!map.TryGetValue(key, out var set)) map[key] = set = new HashSet<T>();
        return set;
    }
}
