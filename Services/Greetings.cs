/// <summary>
/// Персональные приветствия: окно, которое сайт показывает пользователю при каждом открытии
/// и при входе. Список — секция Greetings в secrets.json (почта и текст): почта адресата — личные
/// данные, поэтому она не попадает ни в общедоступный script.js, ни в репозиторий (secrets.json
/// в .gitignore), а текст меняется без правки кода.
/// </summary>
public static class Greetings
{
    private static Dictionary<string, string> _byEmail = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>Читает Greetings при запуске; записи без почты или текста пропускаются.</summary>
    public static void Configure(IConfiguration config)
    {
        _byEmail = config.GetSection("Greetings").GetChildren()
            .Select(entry => (Email: entry["Email"]?.Trim() ?? "", Text: entry["Text"]?.Trim() ?? ""))
            .Where(entry => entry.Email.Length > 0 && entry.Text.Length > 0)
            .GroupBy(entry => entry.Email, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(group => group.Key, group => group.Last().Text, StringComparer.OrdinalIgnoreCase);
    }

    /// <summary>Текст приветствия для пользователя или null, если для него ничего не задано.</summary>
    public static string? For(User user) => _byEmail.GetValueOrDefault(user.Email.Trim());
}
