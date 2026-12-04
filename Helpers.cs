using System.Globalization;

/// <summary>Время в базе хранится строкой UTC в одном формате — здесь всё, что с этим связано.</summary>
public static class DbTime
{
    public const string Format = "yyyy-MM-dd HH:mm:ss";
    private const string PreciseFormat = "yyyy-MM-dd HH:mm:ss.fff";

    /// <summary>Крайнее смещение часового пояса от UTC в минутах (UTC−12 … UTC+14 — с запасом ±14 ч).</summary>
    public const int MaxOffsetMinutes = 14 * 60;

    /// <summary>Смещение часового пояса из запроса (минуты) в допустимых пределах.</summary>
    public static int ClampOffset(int? minutes) => Math.Clamp(minutes ?? 0, -MaxOffsetMinutes, MaxOffsetMinutes);

    public static string Stamp(DateTime utc) => utc.ToString(Format, CultureInfo.InvariantCulture);

    public static string Now() => Stamp(DateTime.UtcNow);

    /// <summary>С миллисекундами: нужно там, где по времени сортируются быстрые последовательные действия (лайки).</summary>
    public static string NowPrecise() => DateTime.UtcNow.ToString(PreciseFormat, CultureInfo.InvariantCulture);

    public static string Today() => DateTime.UtcNow.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    public static bool TryParse(string? text, out DateTime utc) =>
        DateTime.TryParse(text, CultureInfo.InvariantCulture,
            DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out utc);
}

/// <summary>Нормализация текстовых полей из запросов.</summary>
public static class TextInput
{
    /// <summary>Обрезает пробелы; пустая строка превращается в null, слишком длинная — укорачивается.</summary>
    public static string? Clean(string? value, int maxLength = int.MaxValue)
    {
        var text = Required(value);
        if (text.Length == 0) return null;
        return Limit(text, maxLength);
    }

    /// <summary>Обрезает пробелы; null превращается в пустую строку (проверку на пустоту делает вызывающий код).</summary>
    public static string Required(string? value) => (value ?? string.Empty).Trim();

    public static string Limit(string text, int maxLength) =>
        text.Length > maxLength ? text[..maxLength] : text;
}
