using System.Globalization;
using System.Text.RegularExpressions;

/// <summary>
/// Рекомендации: персональные подборки для вошедшего пользователя и для гостя.
///
///   forYou  — «Специально для вас», меняется раз в сутки (в полночь по времени человека):
///             ~60% открытий (ещё не слушал) и ~40% любимого, о чём давно не вспоминал;
///   forHour — «Для этого часа», меняется каждый час: то, что человек (и все остальные)
///             обычно слушает в это время суток, плюс немного нового;
///   artists — все исполнители по интересу; среди первых обязательно есть незнакомые;
///   genres  — жанры по интересу;
///   popular — «Популярное» сейчас: общее для всех.
/// Отдельно — ContinueAsync: «Дальше — похожие треки» после очереди и радио по треку или исполнителю.
///
/// Как считается интерес (подход — по исследованиям рекомендаций для неявных сигналов):
///   1. Профиль. Сигналы трека: прослушивания (свежие весят больше, «полураспад» 21 день),
///      избранное, свой плейлист, лайк альбома; пропуски — минус (ранний пропуск сильнее).
///      Из треков складываются интересы к исполнителям и жанрам, лайк исполнителя — отдельно.
///   2. Коллаборативная фильтрация «трек — трек»: похожие треки — те, что слушают одни и те же
///      люди (косинус по множествам слушателей со сжатием для редких пар). То же для исполнителей.
///   3. Контекст: какие исполнители, жанры и треки человек слушает около этого часа суток
///      (окно-гауссиана по кругу суток), и что в этот час слушают все.
///   4. Холодный старт: пока сигналов мало, больше опираемся на популярность; по мере
///      накопления истории доверие к персональной части растёт (trust = n / (n + 6)).
///   5. Усталость: недавно звучавший трек временно опускается — подборка не повторяет вчерашнее.
///   6. Разнообразие: итоговый список собирается жадно по MMR (Maximal Marginal Relevance) —
///      каждый следующий трек выбирается с учётом похожести на уже выбранные (исполнитель,
///      альбом, жанр); у исполнителя — предел мест, подряд один и тот же исполнитель не идёт.
///   7. Исследование и обновление: небольшой детерминированный «шум» от хеша (человек, день, час)
///      даёт шанс трекам из длинного хвоста; треки вчерашней подборки «Для вас» слегка опускаются —
///      за день обновляется примерно половина списка, но в течение дня он один и тот же.
///   8. Свежесть каталога: недавно добавленные треки получают небольшую надбавку.
///   9. Одна песня — одно место: трек с несколькими исполнителями — один трек каталога (один ID),
///      а разные записи одной песни (альбомная версия и сингл, трек сборника, ускоренная или
///      акустическая версия — см. Rec.SameSong) в один список вместе не попадают.
/// </summary>
public static class Recommender
{
    public const int ForYouCount = 21;
    public const int HourCount = 17;
    public const int PopularCount = 12;

    // --- Профиль
    private const int HistoryDays = 180;
    private const double ListenHalfLifeDays = 21;
    private const double SkipHalfLifeDays = 30;
    private const double FavoriteWeight = 3;
    private const double PlaylistWeight = 2;
    private const double AlbumLikeWeight = 1;
    private const double ArtistLikeWeight = 4;
    private const double EarlySkipWeight = 1.5;   // пропуск в первые 30% трека
    private const double LateSkipWeight = 0.6;
    private const double SkipInfluence = 0.8;     // насколько пропуск гасит положительные сигналы трека

    // --- Коллаборативная фильтрация
    private const int MaxSeeds = 60;              // сколько любимых треков берём «затравкой»
    private const double Shrinkage = 2;           // сжатие похожести пар с малым числом общих слушателей

    // --- Холодный старт и контекст
    private const double TrustHalf = 6;           // при 6 сигналах персональная часть весит половину
    private const double HourSigma = 1.5;         // ширина окна «около этого часа», ч
    private const int TrendingDays = 14;
    private const double TrendingHalfLifeDays = 7;
    private const int FreshDays = 30;

    // --- Сборка списков
    private const double ForYouDiscovery = 0.6;
    private const double HourDiscovery = 0.3;
    private const double MmrLambda = 0.8;
    private const double Jitter = 0.14;           // амплитуда «шума» исследования
    private const double Rotation = 0.1;          // штраф треку из вчерашней подборки «Для вас»
    private const double ForYouArtistCap = 1;     // множитель предела треков одного исполнителя (см. ArtistCap)
    private const double HourArtistCap = 1.4;     // в «часе» привычные исполнители могут звучать чаще

    // --- Продолжение очереди и радио (ContinueAsync)
    public const int ContinueMaxCount = 30;       // больше за один запрос не отдаём
    public const int ContinueMaxSeeds = 10;       // «затравок» больше не нужно: дальние почти ничего не весят
    private const double SeedDecay = 0.65;        // вес следующей «затравки» относительно предыдущей
    private const int AnchorTopTracks = 5;        // у радио по исполнителю «затравка» — его самые слушаемые треки
    private const double AnchorArtistShare = 0.4; // до такой доли списка может занять исполнитель радио
    private const int HardExclude = 30;           // столько последних треков из exclude не вернутся ни в коем случае
    private const double ReplayPenalty = 0.5;     // остальные из exclude — только если предложить больше нечего
    private const double StationFatigueHours = 3; // звучавшее в последние часы опускается (постоянная времени, ч)

    public static async Task<object> BuildAsync(EchoDbContext db, ListenerId who, string day, int hour, int offsetMinutes)
    {
        var now = DateTime.UtcNow;
        var data = await RecData.LoadAsync(db, who, now.AddDays(-HistoryDays), offsetMinutes);
        var tracks = data.Tracks;
        if (tracks.Count == 0)
            return new { day, hour, forYou = Array.Empty<int>(), forHour = Array.Empty<int>(), artists = Array.Empty<int>(), genres = Array.Empty<string>(), popular = Array.Empty<int>() };

        var profile = Profile.Build(data, now, hour);
        var cf = CollaborativeScores(data, profile);
        var artistCf = ArtistCollaborativeScores(data, profile);
        var pop = Popularity(data, now);
        var hourPop = GlobalHourPopularity(data, hour);
        var trust = profile.Signals / (profile.Signals + TrustHalf);
        var seed = who.Who + "|" + day;

        // Базовая релевантность трека: персональная часть, взвешенная доверием, и популярность.
        // daySeed — чей «шум» использовать (по умолчанию сегодняшний; для вчерашней подборки — вчерашний)
        double Relevance(Rec t, string salt, string? daySeed = null)
        {
            var personal = 0.34 * cf.Get(t.Id)
                         + 0.24 * Math.Max(0, profile.Artist.Norm(t.ArtistId))
                         + 0.14 * Math.Max(0, profile.Genre.Norm(t.Genre))
                         + 0.12 * artistCf.Get(t.ArtistId)
                         + 0.16 * pop.Get(t.Id);
            var general = 0.8 * pop.Get(t.Id) + 0.2 * hourPop.Get(t.Id);
            var score = trust * personal + (1 - trust) * general;

            // Пропуски: самого трека и, слабее, «нелюбимого» исполнителя
            score -= 0.45 * Math.Min(1, profile.Skips.GetValueOrDefault(t.Id) / 2);
            score -= 0.25 * Math.Max(0, -profile.Artist.Norm(t.ArtistId));

            // Свежесть каталога
            if (t.AgeDays is { } age && age < FreshDays) score += 0.06 * (1 - age / FreshDays);

            // Исследование: чем меньше знаем о человеке, тем больше разброс
            return score + (Jitter + 0.08 * (1 - trust)) * (Hash01((daySeed ?? seed) + salt + "|" + t.Id) - 0.5);
        }

        var artistsCount = tracks.Select(t => t.ArtistId).Distinct().Count();
        int ArtistCap(int count, double factor) => ArtistLimit(count, artistsCount, factor);

        // Усталость: недавно звучавший трек временно опускается (tau — постоянная времени, ч)
        double Fatigue(Rec t, double tau) =>
            profile.LastHeard.TryGetValue(t.Id, out var last) ? Math.Exp(-(now - last).TotalHours / tau) : 0;

        // --- «Специально для вас»: открытия + любимое, о чём давно не вспоминал.
        // Сначала — та же подборка на вчера (с вчерашним «шумом»): её треки сегодня слегка опускаются.
        var youCap = ArtistCap(ForYouCount, ForYouArtistCap);
        List<int> ForYouList(string daySeed, Func<Rec, double> penalty) =>
            Compose(tracks, profile, ForYouCount, ForYouDiscovery, youCap,
                t => Relevance(t, "", daySeed) - penalty(t),
                t => Relevance(t, "", daySeed) + 0.25 * profile.TrackNorm(t.Id) - 1.2 * Fatigue(t, 36) - penalty(t));
        var yesterday = ForYouList(who.Who + "|" + DayBefore(day), _ => 0).ToHashSet();
        var forYou = ForYouList(seed, t => yesterday.Contains(t.Id) ? Rotation : 0);

        // --- «Для этого часа»: привычки человека в это время суток и общий фон часа
        var hourWeight = Math.Min(1, profile.HourSignals / 3);   // мало истории в этот час — больше общей релевантности
        double HourContext(Rec t) =>
            0.45 * profile.HourTrack.Norm(t.Id) + 0.3 * Math.Max(0, profile.HourArtist.Norm(t.ArtistId))
            + 0.15 * Math.Max(0, profile.HourGenre.Norm(t.Genre)) + 0.1 * hourPop.Get(t.Id);
        double HourScore(Rec t) =>
            0.55 * hourWeight * HourContext(t) + (1 - 0.55 * hourWeight) * Relevance(t, $"|{hour}|h");
        var forHour = Compose(tracks, profile, HourCount, HourDiscovery, ArtistCap(HourCount, HourArtistCap),
            HourScore,
            t => HourScore(t) + 0.15 * profile.TrackNorm(t.Id) - 1.0 * Fatigue(t, 4));

        return new
        {
            day,
            hour,
            forYou,
            forHour,
            artists = RankArtists(data, profile, artistCf, trust, seed),
            genres = RankGenres(data, profile, pop),
            popular = Trending(data, now)
        };
    }

    // ======================================================================
    //  Продолжение очереди и радио
    // ======================================================================

    /// <summary>
    /// «Дальше — похожие треки»: продолжение доигравшей очереди и радио по треку или исполнителю.
    ///
    /// Затравка — треки seeds (первый важнее всех: веса 1; 0,65; 0,42…) и/или исполнитель artistId
    /// (затравкой становятся его самые слушаемые треки — и свои, и с его участием). Оценка трека-кандидата:
    ///   0,38 — похожесть на затравку по общим слушателям (та же «трек — трек», что в «Для вас»,
    ///          только от затравки, а не от всего профиля человека, и без нормировки на максимум:
    ///          пока данных мало, случайное совпадение не раздувается до «очень похож»);
    ///   0,24 — исполнитель (основной или приглашённый): тот же, что в затравке, или похожий на него;
    ///   0,14 — жанр затравки;
    ///   0,12 — вкус самого слушателя — немного: радио по треку не должно превращаться в «Для вас»;
    ///   0,08 — популярность: опора, пока данных о похожести мало;
    ///   0,04 — новинка каталога;
    /// минус пропуски, нелюбимые исполнители и то, что звучало последние часы.
    ///
    /// exclude — недавние треки, самые свежие первыми: первые HardExclude не вернутся вовсе (их только
    /// что слушали или они ещё стоят в очереди), остальные — только если предложить больше нечего.
    /// То же — для других записей тех же песен (Rec.SameSong): после трека с фитом или сингла
    /// не зазвучит его же версия с альбома другого исполнителя или со сборника.
    /// Порядок — MMR с пределом треков на исполнителя (исполнитель радио может занять до 40% списка),
    /// соседние треки — разных исполнителей; у радио по исполнителю первым идёт его трек.
    /// </summary>
    public static async Task<List<int>> ContinueAsync(EchoDbContext db, ListenerId who, IReadOnlyList<int> seeds, int? artistId,
        IReadOnlyList<int> exclude, int count, string day, int hour, int offsetMinutes)
    {
        var now = DateTime.UtcNow;
        var data = await RecData.LoadAsync(db, who, now.AddDays(-HistoryDays), offsetMinutes);
        if (data.Tracks.Count == 0) return [];
        var profile = Profile.Build(data, now, hour);

        // --- Затравка: треки с убывающими весами, у радио по исполнителю — его самые слушаемые треки
        var seedWeights = new Dictionary<int, double>();
        void AddSeed(int trackId, double weight)
        {
            if (data.ById.ContainsKey(trackId)) seedWeights[trackId] = seedWeights.GetValueOrDefault(trackId) + weight;
        }
        for (var i = 0; i < seeds.Count; i++) AddSeed(seeds[i], Math.Pow(SeedDecay, i));

        // Треки исполнителя радио — и его собственные, и те, где он приглашён (feat.)
        var anchor = artistId is { } id && data.Tracks.Any(t => t.Has(id)) ? id : 0;
        if (anchor != 0)
        {
            var top = data.Tracks
                .Where(t => t.Has(anchor))
                .OrderByDescending(t => data.PeopleOfTrack.TryGetValue(t.Id, out var people) ? people.Count : 0)
                .ThenByDescending(t => t.Plays)
                .ThenBy(t => t.Id)
                .Take(AnchorTopTracks)
                .ToList();
            for (var i = 0; i < top.Count; i++) AddSeed(top[i].Id, Math.Pow(SeedDecay, i));
        }
        if (seedWeights.Count == 0) return [];

        // --- Чем затравка «пахнет»: похожие треки, исполнители и жанры
        var trackSim = ItemSimilarity(data, seedWeights.Select(p => (Id: p.Key, Weight: p.Value)).ToList(), normalize: false);
        var artistWeights = new Dictionary<int, double>();
        var genreWeights = new Dictionary<int, double>();
        foreach (var (trackId, weight) in seedWeights)
        {
            var t = data.ById[trackId];
            artistWeights[t.ArtistId] = artistWeights.GetValueOrDefault(t.ArtistId) + weight;
            // Приглашённые в затравке — тоже её исполнители: радио по треку с фитом зовёт и их
            foreach (var feat in t.Feats) artistWeights[feat] = artistWeights.GetValueOrDefault(feat) + weight;
            if (t.Genre != 0) genreWeights[t.Genre] = genreWeights.GetValueOrDefault(t.Genre) + weight;
        }
        var artistSim = ArtistSimilarity(data, artistWeights.Select(p => (Key: p.Key, Weight: p.Value)).ToList(), normalize: false);
        var topArtist = artistWeights.Values.Max();
        var topGenre = genreWeights.Values.DefaultIfEmpty(0).Max();

        // --- Вкус слушателя и популярность — как в «Для вас», но с меньшим весом
        var taste = CollaborativeScores(data, profile);
        var trust = profile.Signals / (profile.Signals + TrustHalf);
        var pop = Popularity(data, now);

        var hard = exclude.Take(HardExclude).Concat(seeds).ToHashSet();
        var soft = exclude.Skip(HardExclude).ToHashSet();
        // Песни недавних треков (по ключу названия): другие их записи исключаются так же, как сами треки
        var hardSongs = SongsOf(data, hard);
        var softSongs = SongsOf(data, soft);
        var noise = who.Who + "|" + day + "|" + string.Join(",", seeds) + "|" + anchor;

        // Близость исполнителя к затравке: он сам в ней или похож на неё по общим слушателям
        double ArtistFit(int artist) => Math.Max(artistWeights.GetValueOrDefault(artist) / topArtist, artistSim.Get(artist));

        double Score(Rec t)
        {
            // У трека с приглашёнными в счёт идёт самый близкий из его исполнителей
            var artistFit = ArtistFit(t.ArtistId);
            foreach (var feat in t.Feats) artistFit = Math.Max(artistFit, ArtistFit(feat));
            var genreFit = topGenre > 0 && t.Genre != 0 ? genreWeights.GetValueOrDefault(t.Genre) / topGenre : 0;
            var personal = 0.5 * taste.Get(t.Id)
                         + 0.3 * Math.Max(0, profile.Artist.Norm(t.ArtistId))
                         + 0.2 * Math.Max(0, profile.Genre.Norm(t.Genre));
            var score = 0.38 * trackSim.Get(t.Id) + 0.24 * artistFit + 0.14 * genreFit + 0.12 * trust * personal + 0.08 * pop.Get(t.Id);
            if (t.AgeDays is { } age && age < FreshDays) score += 0.04 * (1 - age / FreshDays);

            score -= 0.45 * Math.Min(1, profile.Skips.GetValueOrDefault(t.Id) / 2);
            score -= 0.25 * Math.Max(0, -profile.Artist.Norm(t.ArtistId));
            if (profile.LastHeard.TryGetValue(t.Id, out var last))
                score -= 0.6 * Math.Exp(-(now - last).TotalHours / StationFatigueHours);
            if (soft.Contains(t.Id) || softSongs[t.Song].Any(t.SameSong)) score -= ReplayPenalty;

            // Немного «шума»: два радио с одной затравкой в разные дни звучат по-разному
            return score + 0.08 * (Hash01(noise + "|" + t.Id) - 0.5);
        }

        var pool = data.Tracks.Where(t => !hard.Contains(t.Id) && !hardSongs[t.Song].Any(t.SameSong)).ToList();
        if (pool.Count == 0) return [];
        count = Math.Min(count, pool.Count);

        var perArtist = ArtistLimit(count, data.Tracks.Select(t => t.ArtistId).Distinct().Count(), 1);
        var anchorCap = Math.Max(perArtist, (int)Math.Ceiling(count * AnchorArtistShare));
        int CapOf(int artist) => artist == anchor ? anchorCap : perArtist;
        // Трек с участием исполнителя радио — его трек: идёт в его долю списка, а не в предел основного исполнителя
        int OwnerOf(Rec t) => anchor != 0 && t.Has(anchor) ? anchor : t.ArtistId;

        // Оценки — один раз. В MMR идут лучшие треки каждого исполнителя, но не больше трёх его пределов:
        // иначе у исполнителя с большой дискографией верх списка целиком его, MMR упирается в предел,
        // и место остальных исполнителей занимали бы его же треки при добивке
        var scores = pool.ToDictionary(t => t.Id, t => Score(t));
        var ranked = pool.OrderByDescending(t => scores[t.Id]).ThenBy(t => t.Id).ToList();
        var shortlist = ranked.GroupBy(t => OwnerOf(t)).SelectMany(g => g.Take(CapOf(g.Key) * 3)).ToList();
        var picked = Mmr(shortlist, t => scores[t.Id], count, perArtist, [], CapOf, OwnerOf);

        // Каталог маленький и пределы исполнителей не дали набрать список — добираем лучшими по оценке
        // (кроме других записей уже выбранных песен)
        foreach (var t in ranked)
        {
            if (picked.Count >= count) break;
            if (!Repeats(t, picked)) picked.Add(t);
        }

        // Радио по исполнителю начинается с его трека (своего или с его участием)
        if (anchor != 0 && picked.Count > 0 && !picked[0].Has(anchor))
        {
            var first = picked.FindIndex(t => t.Has(anchor));
            if (first > 0)
            {
                var own = picked[first];
                picked.RemoveAt(first);
                picked.Insert(0, own);
            }
        }

        return SpreadArtists(picked).Select(t => t.Id).ToList();
    }

    // ======================================================================
    //  Сигналы похожести и популярности
    // ======================================================================

    /// <summary>Коллаборативная оценка «Для вас»: похожесть на любимые треки человека (затравки из профиля).</summary>
    private static Scores CollaborativeScores(RecData data, Profile profile) => ItemSimilarity(data, profile.Seeds(MaxSeeds));

    /// <summary>
    /// Взвешенная похожесть каждого трека на набор затравок: sim(i, j) = |Uᵢ ∩ Uⱼ| / √(|Uᵢ|·|Uⱼ|) · c / (c + Shrinkage),
    /// где U — люди с положительным сигналом, c — число общих. Сам человек из U исключён (RecData):
    /// он не должен «рекомендовать» сам себе.
    /// normalize — разделить на максимум (0..1). Без нормировки значение само говорит о надёжности:
    /// пара с одним общим слушателем не дотягивает до 0,34, — это нужно продолжению очереди, где
    /// при малом количестве данных нормировка раздувала бы случайное совпадение до «максимально похож».
    /// </summary>
    private static Scores ItemSimilarity(RecData data, IReadOnlyCollection<(int Id, double Weight)> seeds, bool normalize = true)
    {
        var result = new Scores();
        if (seeds.Count == 0) return result;

        var seedWeight = seeds.Sum(s => s.Weight);
        foreach (var (seedId, weight) in seeds)
        {
            if (!data.PeopleOfTrack.TryGetValue(seedId, out var people)) continue;
            var co = new Dictionary<int, int>();
            foreach (var person in people)
                foreach (var other in data.TracksOfPerson[person])
                    if (other != seedId) co[other] = co.GetValueOrDefault(other) + 1;

            foreach (var (other, common) in co)
            {
                var sim = common / Math.Sqrt(people.Count * (double)data.PeopleOfTrack[other].Count) * common / (common + Shrinkage);
                result.Add(other, weight * sim / seedWeight);
            }
        }
        return normalize ? result.Normalized() : result;
    }

    /// <summary>То же на уровне исполнителей: надёжнее на маленьком каталоге и для новых треков.</summary>
    private static Scores ArtistCollaborativeScores(RecData data, Profile profile) => ArtistSimilarity(data, profile.Artist.Positive().ToList());

    /// <summary>
    /// Похожесть исполнителей на заданных (с весами) по общим слушателям; сами заданные в итог не входят.
    /// normalize — как у ItemSimilarity.
    /// </summary>
    private static Scores ArtistSimilarity(RecData data, IReadOnlyCollection<(int Key, double Weight)> liked, bool normalize = true)
    {
        var result = new Scores();
        if (liked.Count == 0) return result;

        var total = liked.Sum(a => a.Weight);
        foreach (var (artistId, weight) in liked)
        {
            if (!data.PeopleOfArtist.TryGetValue(artistId, out var people)) continue;
            foreach (var (other, otherPeople) in data.PeopleOfArtist)
            {
                if (other == artistId) continue;
                var common = otherPeople.Count < people.Count ? otherPeople.Count(people.Contains) : people.Count(otherPeople.Contains);
                if (common == 0) continue;
                var sim = common / Math.Sqrt(people.Count * (double)otherPeople.Count) * common / (common + Shrinkage);
                result.Add(other, weight * sim / total);
            }
        }
        return normalize ? result.Normalized() : result;
    }

    /// <summary>
    /// Популярность трека: сколько разных людей слушали его за последние 30 дней (а не сколько раз —
    /// так один увлечённый слушатель не перевешивает) плюс немного общего счётчика. Логарифм — чтобы
    /// хиты не забивали всё остальное.
    /// </summary>
    private static Scores Popularity(RecData data, DateTime now)
    {
        var since = now.AddDays(-30);
        var people = new Dictionary<int, HashSet<string>>();
        foreach (var e in data.Listens)
            if (e.At >= since)
                (people.TryGetValue(e.TrackId, out var set) ? set : people[e.TrackId] = []).Add(e.Who);

        var result = new Scores();
        foreach (var t in data.Tracks)
            result.Add(t.Id, Math.Log(1 + 2.0 * (people.TryGetValue(t.Id, out var heard) ? heard.Count : 0) + 0.2 * t.Plays));
        return result.Normalized();
    }

    /// <summary>Что все слушают около этого часа (по местному времени того, кто спрашивает).</summary>
    private static Scores GlobalHourPopularity(RecData data, int hour)
    {
        var result = new Scores();
        foreach (var e in data.Listens) result.Add(e.TrackId, HourKernel(e.LocalHour, hour));
        return result.Normalized();
    }

    /// <summary>
    /// «Популярное сейчас»: каждый человек засчитывается треку один раз, свежие — весомее
    /// (полураспад 7 дней) за последние 14 дней. Если свежих данных мало — добираем по общему счётчику.
    /// </summary>
    private static List<int> Trending(RecData data, DateTime now)
    {
        var since = now.AddDays(-TrendingDays);
        var latest = new Dictionary<(int Track, string Who), DateTime>();
        foreach (var e in data.Listens)
            if (e.At >= since && (!latest.TryGetValue((e.TrackId, e.Who), out var at) || e.At > at))
                latest[(e.TrackId, e.Who)] = e.At;

        var score = new Dictionary<int, double>();
        foreach (var (key, at) in latest)
            score[key.Track] = score.GetValueOrDefault(key.Track) + Decay(now - at, TrendingHalfLifeDays);

        return data.Tracks
            .Where(t => score.ContainsKey(t.Id) || t.Plays > 0)
            .OrderByDescending(t => score.GetValueOrDefault(t.Id))
            .ThenByDescending(t => t.Plays)
            .ThenBy(t => t.Id)
            .Take(PopularCount)
            .Select(t => t.Id)
            .ToList();
    }

    // ======================================================================
    //  Исполнители и жанры
    // ======================================================================

    /// <summary>
    /// Исполнители по интересу. Первые 12 (столько видно на главной) — не только знакомые:
    /// примерно каждый третий — исполнитель, которого человек ещё не слушал, но который похож
    /// на любимых (коллаборативно или по жанрам). Дальше — все по оценке.
    /// </summary>
    private static List<int> RankArtists(RecData data, Profile profile, Scores artistCf, double trust, string seed)
    {
        var listeners = new Scores();
        foreach (var (artistId, people) in data.PeopleOfArtist) listeners.Add(artistId, Math.Log(1 + people.Count));
        listeners = listeners.Normalized();

        var ranked = data.Tracks
            .GroupBy(t => t.ArtistId)
            .Select(g =>
            {
                var affinity = profile.Artist.Norm(g.Key);
                var genreFit = g.Average(t => Math.Max(0, profile.Genre.Norm(t.Genre)));
                var personal = 0.45 * Math.Max(0, affinity) + 0.3 * artistCf.Get(g.Key) + 0.25 * genreFit;
                var score = trust * personal + (1 - trust) * listeners.Get(g.Key) + 0.15 * listeners.Get(g.Key)
                          - 0.4 * Math.Max(0, -affinity)
                          + 0.1 * (Hash01(seed + "|ar|" + g.Key) - 0.5);
                return (Id: g.Key, Score: score, Known: affinity > 0);
            })
            .OrderByDescending(x => x.Score)
            .ThenBy(x => x.Id)
            .ToList();

        // Каждое третье место из первых 12 — для незнакомого исполнителя (если такие есть)
        var known = new Queue<int>(ranked.Where(x => x.Known).Select(x => x.Id));
        var fresh = new Queue<int>(ranked.Where(x => !x.Known).Select(x => x.Id));
        var result = new List<int>();
        while (result.Count < 12 && (known.Count > 0 || fresh.Count > 0))
        {
            var wantFresh = result.Count % 3 == 2;
            var queue = (wantFresh ? fresh : known).Count > 0 ? (wantFresh ? fresh : known) : (wantFresh ? known : fresh);
            result.Add(queue.Dequeue());
        }
        result.AddRange(ranked.Select(x => x.Id).Where(id => !result.Contains(id)));
        return result;
    }

    /// <summary>Жанры: интерес человека, популярность жанра и то, что он слушает в этот час.</summary>
    private static List<string> RankGenres(RecData data, Profile profile, Scores pop)
    {
        return data.Tracks
            .Where(t => t.Genre != 0 && data.GenreNames.ContainsKey(t.Genre))
            .GroupBy(t => t.Genre)
            .Select(g => (
                Name: data.GenreNames[g.Key],
                Score: 0.6 * Math.Max(0, profile.Genre.Norm(g.Key))
                     + 0.3 * g.Max(t => pop.Get(t.Id))
                     + 0.1 * Math.Max(0, profile.HourGenre.Norm(g.Key))))
            .OrderByDescending(x => x.Score)
            .ThenBy(x => x.Name, StringComparer.Ordinal)
            .Select(x => x.Name)
            .ToList();
    }

    // ======================================================================
    //  Сборка списка: открытия + знакомое, разнообразие по MMR
    // ======================================================================

    /// <summary>
    /// Список из count треков: доля discovery — то, что человек ещё не слушал (оценка fresh), остальное —
    /// знакомое и любимое (оценка known; недавно звучавшее туда не попадает благодаря усталости).
    /// Каждая часть выбирается по MMR, затем части переплетаются так, чтобы новое шло вперемешку
    /// со знакомым и один исполнитель не стоял подряд. Если какой-то части не хватает — добираем другой.
    /// </summary>
    private static List<int> Compose(List<Rec> tracks, Profile profile, int count, double discovery, int perArtist,
        Func<Rec, double> fresh, Func<Rec, double> known)
    {
        var heard = tracks.Where(t => profile.Known.Contains(t.Id)).ToList();
        var unheard = tracks.Where(t => !profile.Known.Contains(t.Id) && !profile.Skips.ContainsKey(t.Id)).ToList();

        // У нового человека знакомого нет — всё будет открытиями
        var wantFresh = heard.Count == 0 ? count : (int)Math.Round(count * discovery);
        var freshPick = Mmr(unheard, fresh, wantFresh, perArtist, []);
        var knownPick = Mmr(heard, known, count - freshPick.Count, perArtist, freshPick);
        if (freshPick.Count + knownPick.Count < count)   // знакомого не хватило — ещё открытий
            freshPick.AddRange(Mmr(unheard.Where(t => !freshPick.Contains(t)).ToList(), fresh,
                count - freshPick.Count - knownPick.Count, perArtist, [.. freshPick, .. knownPick]));
        if (freshPick.Count + knownPick.Count < count)   // каталог совсем маленький — всё подряд (но песня — один раз)
            foreach (var t in tracks.OrderByDescending(fresh).ThenBy(x => x.Id))
            {
                if (freshPick.Count + knownPick.Count >= count) break;
                if (!Repeats(t, freshPick) && !Repeats(t, knownPick)) knownPick.Add(t);
            }

        return Interleave(freshPick, knownPick, discovery).Select(t => t.Id).ToList();
    }

    /// <summary>
    /// Maximal Marginal Relevance: на каждом шаге берём трек с наибольшим
    /// λ·оценка − (1 − λ)·max похожести на уже выбранные. Плюс жёсткий предел треков одного исполнителя;
    /// capOf задаёт его отдельно для некоторых исполнителей (у исполнителя радио он выше).
    /// Другая запись уже выбранной песни (Rec.SameSong) не берётся вовсе.
    /// </summary>
    private static List<Rec> Mmr(List<Rec> pool, Func<Rec, double> score, int count, int perArtist, List<Rec> already,
        Func<int, int>? capOf = null, Func<Rec, int>? ownerOf = null)
    {
        // Чей трек для предела: по умолчанию — основного исполнителя (радио исполнителя считает своими и треки с его участием)
        int Owner(Rec t) => ownerOf?.Invoke(t) ?? t.ArtistId;

        var result = new List<Rec>();
        if (count <= 0 || pool.Count == 0) return result;

        var scores = pool.ToDictionary(t => t.Id, score);
        var min = scores.Values.Min();
        var range = Math.Max(1e-9, scores.Values.Max() - min);
        var candidates = pool.OrderByDescending(t => scores[t.Id]).ThenBy(t => t.Id).Take(Math.Max(count * 6, 60)).ToList();
        var perCount = already.GroupBy(t => Owner(t)).ToDictionary(g => g.Key, g => g.Count());

        while (result.Count < count && candidates.Count > 0)
        {
            Rec? best = null;
            var bestValue = double.MinValue;
            foreach (var t in candidates)
            {
                var owner = Owner(t);
                if (perCount.GetValueOrDefault(owner) >= (capOf?.Invoke(owner) ?? perArtist)) continue;
                if (Repeats(t, result) || Repeats(t, already)) continue;
                var redundancy = 0.0;
                foreach (var s in result) redundancy = Math.Max(redundancy, Similarity(t, s));
                foreach (var s in already) redundancy = Math.Max(redundancy, Similarity(t, s));
                var value = MmrLambda * (scores[t.Id] - min) / range - (1 - MmrLambda) * redundancy;
                if (value > bestValue) (best, bestValue) = (t, value);
            }
            if (best == null) break;   // остались только исполнители, исчерпавшие лимит
            result.Add(best);
            candidates.Remove(best);
            var bestOwner = Owner(best);
            perCount[bestOwner] = perCount.GetValueOrDefault(bestOwner) + 1;
        }
        return result;
    }

    /// <summary>Трек уже есть в списке — он сам или другая запись той же песни (Rec.SameSong).</summary>
    private static bool Repeats(Rec t, List<Rec> list)
    {
        foreach (var s in list)
            if (s.Id == t.Id || s.SameSong(t)) return true;
        return false;
    }

    /// <summary>Треки каталога из набора ID, сгруппированные по ключу песни — для быстрой проверки SameSong.</summary>
    private static ILookup<string, Rec> SongsOf(RecData data, IEnumerable<int> ids) =>
        ids.Where(data.ById.ContainsKey).Select(id => data.ById[id]).ToLookup(t => t.Song);

    /// <summary>Похожесть двух треков для разнообразия: исполнитель, альбом, жанр.</summary>
    private static double Similarity(Rec a, Rec b) =>
        Math.Min(1, (a.ArtistId == b.ArtistId ? 0.6 : 0) + (a.AlbumId != 0 && a.AlbumId == b.AlbumId ? 0.25 : 0) + (a.Genre != 0 && a.Genre == b.Genre ? 0.15 : 0));

    /// <summary>
    /// Переплетает открытия и знакомое в пропорции discovery (по порядку важности внутри частей)
    /// и разводит соседние треки одного исполнителя.
    /// </summary>
    private static List<Rec> Interleave(List<Rec> fresh, List<Rec> known, double discovery)
    {
        var merged = new List<Rec>();
        int f = 0, k = 0;
        while (f < fresh.Count || k < known.Count)
        {
            // Берём ту часть, которая сейчас «отстаёт» от своей доли
            var takeFresh = k >= known.Count || (f < fresh.Count && (f + 1) / discovery <= (k + 1) / (1 - discovery) + 1e-9);
            merged.Add(takeFresh ? fresh[f++] : known[k++]);
        }
        return SpreadArtists(merged);
    }

    /// <summary>Разводит соседние треки одного исполнителя обменом с ближайшим подходящим дальше по списку; первый трек остаётся первым.</summary>
    private static List<Rec> SpreadArtists(List<Rec> list)
    {
        for (var i = 1; i < list.Count; i++)
        {
            if (list[i].ArtistId != list[i - 1].ArtistId) continue;
            var j = list.FindIndex(i + 1, t => t.ArtistId != list[i - 1].ArtistId && (i + 1 >= list.Count || t.ArtistId != list[i + 1].ArtistId));
            if (j > 0) (list[i], list[j]) = (list[j], list[i]);
        }
        return list;
    }

    /// <summary>
    /// Предел треков одного исполнителя в списке — от размера каталога: count / √(число исполнителей).
    /// На маленьком каталоге (у жанра один-два исполнителя) жёсткое «не больше трёх» убивало точность.
    /// </summary>
    private static int ArtistLimit(int count, int artistsCount, double factor) =>
        Math.Clamp((int)Math.Ceiling(count / Math.Sqrt(Math.Max(1, artistsCount)) * factor), 2, Math.Max(2, count));

    // ======================================================================
    //  Вспомогательное
    // ======================================================================

    /// <summary>Предыдущий день для ключа "yyyy-MM-dd" (если формат неожиданный — тот же день).</summary>
    private static string DayBefore(string day) =>
        DateTime.TryParseExact(day, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date)
            ? date.AddDays(-1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
            : day;

    /// <summary>Вес «через age», если вес за halfLife дней падает вдвое.</summary>
    private static double Decay(TimeSpan age, double halfLifeDays) => Math.Pow(0.5, Math.Max(0, age.TotalDays) / halfLifeDays);

    /// <summary>Близость часа события к нужному часу по кругу суток (гауссиана, σ = 1,5 ч).</summary>
    private static double HourKernel(int eventHour, int hour)
    {
        var d = Math.Abs(eventHour - hour);
        d = Math.Min(d, 24 - d);
        return Math.Exp(-d * d / (2 * HourSigma * HourSigma));
    }

    /// <summary>Стабильное псевдослучайное число 0..1 для строки (FNV-1a) — одинаковое между перезапусками.</summary>
    private static double Hash01(string key)
    {
        uint h = 2166136261;
        foreach (var ch in key)
        {
            h ^= ch;
            h *= 16777619;
        }
        return h / (double)uint.MaxValue;
    }

    // ======================================================================
    //  Профиль человека
    // ======================================================================

    private sealed class Profile
    {
        /// <summary>Итоговый вес трека: положительные сигналы минус пропуски.</summary>
        public Dictionary<int, double> Track { get; } = [];
        public Weights Artist { get; } = new();
        public Weights Genre { get; } = new();
        public Weights HourTrack { get; } = new();
        public Weights HourArtist { get; } = new();
        public Weights HourGenre { get; } = new();
        /// <summary>Сила пропусков трека (с затуханием).</summary>
        public Dictionary<int, double> Skips { get; } = [];
        /// <summary>Когда трек звучал последний раз (UTC).</summary>
        public Dictionary<int, DateTime> LastHeard { get; } = [];
        /// <summary>Треки, с которыми у человека был положительный контакт.</summary>
        public HashSet<int> Known { get; } = [];
        /// <summary>Сколько всего сигналов — для доверия к персональной части.</summary>
        public double Signals { get; private set; }
        /// <summary>Сколько истории около этого часа.</summary>
        public double HourSignals { get; private set; }

        private double _maxTrack;

        public double TrackNorm(int id) => _maxTrack > 0 && Track.TryGetValue(id, out var v) ? Math.Max(0, v) / _maxTrack : 0;

        /// <summary>Самые любимые треки — «затравки» для коллаборативной фильтрации.</summary>
        public List<(int Id, double Weight)> Seeds(int limit) => Track
            .Where(p => p.Value > 0)
            .OrderByDescending(p => p.Value)
            .ThenBy(p => p.Key)
            .Take(limit)
            .Select(p => (p.Key, p.Value))
            .ToList();

        public static Profile Build(RecData data, DateTime now, int hour)
        {
            var p = new Profile();
            var positive = new Dictionary<int, double>();
            void Like(int id, double w)
            {
                if (!data.ById.ContainsKey(id)) return;
                positive[id] = positive.GetValueOrDefault(id) + w;
                p.Known.Add(id);
            }

            foreach (var e in data.Mine)
            {
                if (!data.ById.TryGetValue(e.TrackId, out var t)) continue;
                var w = Decay(now - e.At, ListenHalfLifeDays);
                Like(e.TrackId, w);
                if (!p.LastHeard.TryGetValue(e.TrackId, out var last) || e.At > last) p.LastHeard[e.TrackId] = e.At;

                var near = HourKernel(e.LocalHour, hour) * w;
                p.HourTrack.Add(t.Id, near);
                p.HourArtist.Add(t.ArtistId, near);
                p.HourGenre.Add(t.Genre, near);
                p.HourSignals += near;
            }
            foreach (var id in data.MyFavorites) Like(id, FavoriteWeight);
            foreach (var id in data.MyPlaylistTracks) Like(id, PlaylistWeight);
            foreach (var id in data.MyAlbumTracks) Like(id, AlbumLikeWeight);

            foreach (var s in data.MySkips)
            {
                var w = (s.Early ? EarlySkipWeight : LateSkipWeight) * Decay(now - s.At, SkipHalfLifeDays);
                p.Skips[s.TrackId] = p.Skips.GetValueOrDefault(s.TrackId) + w;
            }

            // Итог по трекам → интересы к исполнителям и жанрам (пропуски тянут вниз)
            foreach (var id in positive.Keys.Union(p.Skips.Keys))
            {
                if (!data.ById.TryGetValue(id, out var t)) continue;
                var value = positive.GetValueOrDefault(id) - SkipInfluence * p.Skips.GetValueOrDefault(id);
                p.Track[id] = value;
                p.Artist.Add(t.ArtistId, value);
                p.Genre.Add(t.Genre, value);
            }
            foreach (var artistId in data.MyArtistLikes)
            {
                p.Artist.Add(artistId, ArtistLikeWeight);
                var genres = data.Tracks.Where(t => t.ArtistId == artistId && t.Genre != 0).ToList();
                foreach (var t in genres) p.Genre.Add(t.Genre, 1.0 / genres.Count);
            }

            p.Signals = positive.Count + data.MyArtistLikes.Count;
            p._maxTrack = p.Track.Values.DefaultIfEmpty(0).Max();
            return p;
        }
    }

    /// <summary>Веса по ключу с нормировкой на самый сильный положительный (отрицательные — до −1).</summary>
    private sealed class Weights
    {
        private readonly Dictionary<int, double> _w = [];
        private double? _max;

        public void Add(int key, double weight)
        {
            if (key == 0) return;   // 0 — «без жанра/исполнителя»
            _w[key] = _w.GetValueOrDefault(key) + weight;
            _max = null;
        }

        public double Norm(int key)
        {
            _max ??= _w.Values.Select(v => Math.Abs(v)).DefaultIfEmpty(0).Max();
            return _max > 0 && _w.TryGetValue(key, out var v) ? Math.Clamp(v / _max.Value, -1, 1) : 0;
        }

        public IEnumerable<(int Key, double Weight)> Positive() => _w.Where(p => p.Value > 0).Select(p => (p.Key, p.Value));
    }

    /// <summary>Оценки по ключу; Normalized — деление на максимум (0..1).</summary>
    private sealed class Scores
    {
        private readonly Dictionary<int, double> _s = [];

        public void Add(int key, double value) => _s[key] = _s.GetValueOrDefault(key) + value;

        public double Get(int key) => _s.GetValueOrDefault(key);

        public Scores Normalized()
        {
            var max = _s.Values.DefaultIfEmpty(0).Max();
            var result = new Scores();
            if (max > 0) foreach (var (k, v) in _s) result._s[k] = v / max;
            return result;
        }
    }
}

/// <summary>Трек-кандидат.</summary>
public sealed partial class Rec
{
    public int Id { get; init; }
    public int ArtistId { get; init; }
    public int AlbumId { get; init; }
    public int Genre { get; init; }
    public int Plays { get; init; }
    /// <summary>Сколько дней трек в каталоге; null — дата неизвестна.</summary>
    public double? AgeDays { get; init; }
    /// <summary>Ключ песни по названию (см. SongKey).</summary>
    public string Song { get; init; } = "";

    /// <summary>Приглашённые исполнители из каталога (feat.), кроме основного.</summary>
    public List<int> Feats { get; } = [];

    /// <summary>Трек исполнителя: его собственный или тот, где он приглашён.</summary>
    public bool Has(int artistId) => ArtistId == artistId || Feats.Contains(artistId);

    /// <summary>
    /// Другая запись той же песни: тот же ключ названия и общий исполнитель (основной или приглашённый).
    /// Так совпадают альбомная версия и сингл, трек сборника, «(Acoustic)», «(Sped Up Version)», ремикс;
    /// одноимённые песни разных исполнителей — нет.
    /// </summary>
    public bool SameSong(Rec other)
    {
        if (Song.Length == 0 || Song != other.Song) return false;
        if (other.Has(ArtistId)) return true;
        foreach (var feat in Feats)
            if (other.Has(feat)) return true;
        return false;
    }

    /// <summary>
    /// Ключ песни: название без приписок в скобках («(feat. …)», «(Acoustic)», «[Remix]», «(Sped Up Version)»)
    /// и хвоста « feat. …», без регистра, «ё» и знаков препинания. Если без скобок ничего не осталось —
    /// ключ из всего названия.
    /// </summary>
    public static string SongKey(string title)
    {
        static string Clean(string s) =>
            NonWord().Replace(s.ToLowerInvariant().Replace('ё', 'е'), " ").Trim();
        var core = Clean(FeatTail().Replace(Brackets().Replace(title, " "), ""));
        return core.Length > 0 ? core : Clean(title);
    }

    [GeneratedRegex(@"[(\[][^)\]]*[)\]]")]
    private static partial Regex Brackets();

    [GeneratedRegex(@"\s(?:feat|ft)\.?\s.*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex FeatTail();

    [GeneratedRegex(@"[^\p{L}\p{N}]+")]
    private static partial Regex NonWord();
}

/// <summary>
/// Все данные для одного расчёта: каталог, история всех людей (для похожести и популярности)
/// и сигналы самого человека. Загружается несколькими запросами одним соединением.
/// </summary>
public sealed class RecData
{
    public sealed record Event(string Who, int TrackId, DateTime At, int LocalHour);
    public sealed record SkipEvent(int TrackId, DateTime At, bool Early);

    public List<Rec> Tracks { get; } = [];
    public Dictionary<int, Rec> ById { get; } = [];
    public Dictionary<int, string> GenreNames { get; } = [];

    /// <summary>Прослушивания всех людей за период ("u5"/"g…").</summary>
    public List<Event> Listens { get; } = [];
    /// <summary>Положительные связи «человек — трек»: прослушивания, избранное, плейлисты.</summary>
    public Dictionary<string, HashSet<int>> TracksOfPerson { get; } = [];
    public Dictionary<int, HashSet<string>> PeopleOfTrack { get; } = [];
    public Dictionary<int, HashSet<string>> PeopleOfArtist { get; } = [];

    // Сигналы самого человека
    public List<Event> Mine { get; } = [];
    public List<SkipEvent> MySkips { get; } = [];
    public List<int> MyFavorites { get; } = [];
    public List<int> MyPlaylistTracks { get; } = [];
    public List<int> MyAlbumTracks { get; } = [];
    public List<int> MyArtistLikes { get; } = [];

    public static async Task<RecData> LoadAsync(EchoDbContext db, ListenerId who, DateTime since, int offsetMinutes)
    {
        var data = new RecData();
        var userId = who.User?.UserID ?? 0;
        var args = new Dictionary<string, object>
        {
            ["$since"] = DbTime.Stamp(since),
            ["$user"] = userId,
            ["$identity"] = who.Identity
        };

        await RawSql.UseAsync(db, args, async q =>
        {
            var now = DateTime.UtcNow;

            // Каталог: только то, что можно проиграть
            foreach (var t in await q.RowsAsync("""
                SELECT t.TrackID, a.ArtistID, t.AlbumID, COALESCE(t.GenreID, 0), t.PlayCount, t.CreatedAt, t.Title
                FROM Tracks t JOIN Albums a ON a.AlbumID = t.AlbumID
                WHERE t.AudioUrl IS NOT NULL AND t.AudioUrl <> ''
                """, r => new Rec
                {
                    Id = (int)RawSql.Long(r, 0),
                    ArtistId = (int)RawSql.Long(r, 1),
                    AlbumId = (int)RawSql.Long(r, 2),
                    Genre = (int)RawSql.Long(r, 3),
                    Plays = (int)RawSql.Long(r, 4),
                    AgeDays = DbTime.TryParse(RawSql.Text(r, 5), out var added) ? (now - added).TotalDays : null,
                    Song = Rec.SongKey(RawSql.Text(r, 6))
                }))
            {
                data.Tracks.Add(t);
                data.ById[t.Id] = t;
            }
            foreach (var (id, name) in await q.RowsAsync("SELECT GenreID, Name FROM Genres",
                r => ((int)RawSql.Long(r, 0), RawSql.Text(r, 1))))
                data.GenreNames[id] = name;

            // Приглашённые из каталога: в радио исполнителя звучат и треки, где он приглашён
            foreach (var (trackId, artistId) in await q.RowsAsync(
                "SELECT TrackID, ArtistID FROM TrackArtists WHERE ArtistID IS NOT NULL ORDER BY TrackID, Position",
                r => ((int)RawSql.Long(r, 0), (int)RawSql.Long(r, 1))))
                if (data.ById.TryGetValue(trackId, out var rec) && rec.ArtistId != artistId && !rec.Feats.Contains(artistId))
                    rec.Feats.Add(artistId);

            // «Не рекомендовать»: трека и исполнителя, которых человек убрал, для его подборок, автопродолжения
            // и радио в каталоге нет — ни среди кандидатов, ни в расчёте его вкуса
            if (userId != 0)
            {
                var hiddenTracks = new HashSet<int>(await q.RowsAsync(
                    "SELECT TrackID FROM TrackDislikes WHERE UserID = $user", r => (int)RawSql.Long(r, 0)));
                var hiddenArtists = new HashSet<int>(await q.RowsAsync(
                    "SELECT ArtistID FROM ArtistDislikes WHERE UserID = $user", r => (int)RawSql.Long(r, 0)));
                if (hiddenTracks.Count + hiddenArtists.Count > 0)
                {
                    data.Tracks.RemoveAll(x => hiddenTracks.Contains(x.Id) || hiddenArtists.Contains(x.ArtistId) || x.Feats.Any(hiddenArtists.Contains));
                    foreach (var trackId in data.ById.Keys.Except(data.Tracks.Select(x => x.Id)).ToList())
                        data.ById.Remove(trackId);
                }
            }

            // Прослушивания всех (пользователи и гости) за период
            foreach (var (person, trackId, at) in await q.RowsAsync("""
                SELECT 'u' || UserID, TrackID, ListenedAt FROM Listens WHERE ListenedAt >= $since
                UNION ALL
                SELECT 'g' || GuestID, TrackID, ListenedAt FROM GuestListens WHERE ListenedAt >= $since
                """, r => (RawSql.Text(r, 0), (int)RawSql.Long(r, 1), RawSql.Text(r, 2))))
            {
                if (!data.ById.ContainsKey(trackId) || !DbTime.TryParse(at, out var time)) continue;
                var e = new Event(person, trackId, time, time.AddMinutes(offsetMinutes).Hour);
                data.Listens.Add(e);
                data.Link(person, trackId);
                if (person == who.Who) data.Mine.Add(e);
            }

            // Избранное и свои плейлисты всех пользователей — тоже положительные связи для похожести
            foreach (var (person, trackId) in await q.RowsAsync("""
                SELECT 'u' || UserID, TrackID FROM Favorites
                UNION
                SELECT 'u' || p.UserID, pt.TrackID FROM PlaylistTracks pt JOIN Playlists p ON p.PlaylistID = pt.PlaylistID
                """, r => (RawSql.Text(r, 0), (int)RawSql.Long(r, 1))))
                data.Link(person, trackId);

            // Сигналы самого человека (у гостя — только прослушивания и пропуски)
            foreach (var (trackId, at, seconds) in await q.RowsAsync("""
                SELECT s.TrackID, s.SkippedAt, s.Seconds FROM Skips s WHERE s.Identity = $identity AND s.SkippedAt >= $since
                """, r => ((int)RawSql.Long(r, 0), RawSql.Text(r, 1), RawSql.Long(r, 2))))
            {
                if (!data.ById.ContainsKey(trackId) || !DbTime.TryParse(at, out var time)) continue;
                data.MySkips.Add(new SkipEvent(trackId, time, seconds < 30));
            }
            if (userId == 0) return 0;

            data.MyFavorites.AddRange(await q.RowsAsync("SELECT TrackID FROM Favorites WHERE UserID = $user", r => (int)RawSql.Long(r, 0)));
            data.MyPlaylistTracks.AddRange(await q.RowsAsync("""
                SELECT pt.TrackID FROM PlaylistTracks pt JOIN Playlists p ON p.PlaylistID = pt.PlaylistID WHERE p.UserID = $user
                """, r => (int)RawSql.Long(r, 0)));
            data.MyAlbumTracks.AddRange(await q.RowsAsync("""
                SELECT t.TrackID FROM AlbumLikes l JOIN Tracks t ON t.AlbumID = l.AlbumID WHERE l.UserID = $user
                """, r => (int)RawSql.Long(r, 0)));
            data.MyArtistLikes.AddRange(await q.RowsAsync("SELECT ArtistID FROM ArtistLikes WHERE UserID = $user", r => (int)RawSql.Long(r, 0)));
            return 0;
        });

        // Сам человек не участвует в расчёте похожести: иначе его же вкус «подтверждал» бы сам себя
        if (data.TracksOfPerson.Remove(who.Who, out var own))
            foreach (var trackId in own)
            {
                data.PeopleOfTrack[trackId].Remove(who.Who);
                data.PeopleOfArtist[data.ById[trackId].ArtistId].Remove(who.Who);
            }
        return data;
    }

    private void Link(string person, int trackId)
    {
        if (!ById.TryGetValue(trackId, out var t)) return;
        (TracksOfPerson.TryGetValue(person, out var tracks) ? tracks : TracksOfPerson[person] = []).Add(trackId);
        (PeopleOfTrack.TryGetValue(trackId, out var people) ? people : PeopleOfTrack[trackId] = []).Add(person);
        (PeopleOfArtist.TryGetValue(t.ArtistId, out var fans) ? fans : PeopleOfArtist[t.ArtistId] = []).Add(person);
    }
}
