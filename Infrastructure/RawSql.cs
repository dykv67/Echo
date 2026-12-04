using System.Data.Common;
using System.Globalization;
using Microsoft.EntityFrameworkCore;

/// <summary>
/// Чтение произвольных SQL-выборок (агрегаты, UNION разных таблиц) через соединение EF Core.
/// Нужен там, где LINQ неудобен или неэффективен: статистика, рекомендации.
/// Параметры — по имени ($name); в команду попадают только те, что упомянуты в тексте запроса.
/// </summary>
public sealed class RawSql(EchoDbContext db, IReadOnlyDictionary<string, object> args)
{
    /// <summary>Открывает соединение на время работы body (если оно ещё не открыто) и закрывает после.</summary>
    public static async Task<T> UseAsync<T>(EchoDbContext db, IReadOnlyDictionary<string, object> args, Func<RawSql, Task<T>> body)
    {
        await db.Database.OpenConnectionAsync();
        try
        {
            return await body(new RawSql(db, args));
        }
        finally
        {
            await db.Database.CloseConnectionAsync();
        }
    }

    public async Task<List<T>> RowsAsync<T>(string sql, Func<DbDataReader, T> map)
    {
        await using var cmd = db.Database.GetDbConnection().CreateCommand();
        cmd.CommandText = sql;
        foreach (var (name, value) in args)
        {
            if (!sql.Contains(name, StringComparison.Ordinal)) continue;
            var p = cmd.CreateParameter();
            p.ParameterName = name;
            p.Value = value;
            cmd.Parameters.Add(p);
        }

        var rows = new List<T>();
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync()) rows.Add(map(reader));
        return rows;
    }

    /// <summary>Целое из колонки; NULL — 0.</summary>
    public static long Long(DbDataReader reader, int i) =>
        reader.IsDBNull(i) ? 0 : Convert.ToInt64(reader.GetValue(i), CultureInfo.InvariantCulture);

    /// <summary>Строка из колонки; NULL — пустая строка.</summary>
    public static string Text(DbDataReader reader, int i) =>
        reader.IsDBNull(i) ? "" : Convert.ToString(reader.GetValue(i), CultureInfo.InvariantCulture) ?? "";
}
