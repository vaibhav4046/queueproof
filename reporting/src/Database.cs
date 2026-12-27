using System.Data;
using System.Globalization;
using System.Reflection;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Microsoft.Data.Sqlite;

namespace QueueProof.Reporting;

public static class Database
{
    /// <summary>Report tables in delete order: a child comes before its parent.</summary>
    private static readonly string[] Tables = ["citation", "ranking_item", "ranking_run", "triage", "proposal", "query_run"];

    private static string Resource(string name)
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name)
            ?? throw new InvalidOperationException($"Missing embedded file {name}.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }

    public static IReadOnlyDictionary<string, string> ExportQueries() =>
        Regex.Split(Resource("export-queries.sql"), @"^-- table: ", RegexOptions.Multiline)
            .Skip(1)
            .Select(block => block.Split('\n', 2))
            .ToDictionary(part => part[0].Trim(), part => part[1].Trim());

    /// <summary>Create the database and its tables when they do not exist.</summary>
    public static async Task EnsureSchemaAsync(string connectionString, CancellationToken cancel = default)
    {
        var target = new SqlConnectionStringBuilder(connectionString);
        var name = target.InitialCatalog;
        if (!Regex.IsMatch(name, "^[A-Za-z][A-Za-z0-9_]{0,60}$"))
            throw new InvalidOperationException("The connection string needs a plain Database name.");

        var master = new SqlConnectionStringBuilder(connectionString) { InitialCatalog = "master" };
        await using (var connection = new SqlConnection(master.ConnectionString))
        {
            await connection.OpenAsync(cancel);
            // The name passed the pattern above. CREATE DATABASE takes no parameter.
            await using var create = new SqlCommand($"IF DB_ID(@name) IS NULL CREATE DATABASE [{name}]", connection);
            create.Parameters.AddWithValue("@name", name);
            await create.ExecuteNonQueryAsync(cancel);
        }

        await using var database = new SqlConnection(connectionString);
        await database.OpenAsync(cancel);
        await using var schema = new SqlCommand(Resource("schema.sql"), database);
        await schema.ExecuteNonQueryAsync(cancel);
    }

    /// <summary>
    /// Replace the reporting copy with the content of a QueueProof SQLite database. One
    /// transaction: a failed import leaves the last good copy.
    /// </summary>
    public static async Task<int> ImportAsync(string sqlitePath, string connectionString, CancellationToken cancel = default)
    {
        if (!File.Exists(sqlitePath)) throw new FileNotFoundException("QueueProof database not found.", sqlitePath);
        await EnsureSchemaAsync(connectionString, cancel);

        var source = new SqliteConnectionStringBuilder { DataSource = sqlitePath, Mode = SqliteOpenMode.ReadOnly, Pooling = false };
        await using var sqlite = new SqliteConnection(source.ConnectionString);
        await sqlite.OpenAsync(cancel);
        var queries = ExportQueries();

        await using var connection = new SqlConnection(connectionString);
        await connection.OpenAsync(cancel);
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(cancel);
        foreach (var table in Tables)
        {
            await using var clear = new SqlCommand($"DELETE FROM dbo.{table}", connection, transaction);
            await clear.ExecuteNonQueryAsync(cancel);
        }

        var total = 0;
        foreach (var table in Tables.Reverse())
        {
            var rows = await ReadAsync(sqlite, queries[table], connection, transaction, table, cancel);
            using var copy = new SqlBulkCopy(connection, SqlBulkCopyOptions.CheckConstraints, transaction)
            {
                DestinationTableName = $"dbo.{table}",
            };
            foreach (DataColumn column in rows.Columns) copy.ColumnMappings.Add(column.ColumnName, column.ColumnName);
            await copy.WriteToServerAsync(rows, cancel);
            total += rows.Rows.Count;
        }

        await using var log = new SqlCommand(
            "INSERT INTO dbo.import_log (imported_at, row_count) VALUES (SYSUTCDATETIME(), @rows)", connection, transaction);
        log.Parameters.AddWithValue("@rows", total);
        await log.ExecuteNonQueryAsync(cancel);
        await transaction.CommitAsync(cancel);
        return total;
    }

    /// <summary>Read one source query into a table that has the column types of the target.</summary>
    private static async Task<DataTable> ReadAsync(
        SqliteConnection sqlite, string query, SqlConnection connection, SqlTransaction transaction,
        string table, CancellationToken cancel)
    {
        var rows = new DataTable();
        await using (var shape = new SqlCommand($"SELECT TOP 0 * FROM dbo.{table}", connection, transaction))
        await using (var reader = await shape.ExecuteReaderAsync(cancel))
        {
            for (var index = 0; index < reader.FieldCount; index++)
                rows.Columns.Add(reader.GetName(index), reader.GetFieldType(index));
        }

        await using var command = sqlite.CreateCommand();
        command.CommandText = query;
        await using var source = await command.ExecuteReaderAsync(cancel);
        while (await source.ReadAsync(cancel))
        {
            var row = rows.NewRow();
            for (var index = 0; index < source.FieldCount; index++)
            {
                var column = rows.Columns[source.GetName(index)]!;
                row[column] = source.IsDBNull(index) ? DBNull.Value : Convert(source.GetValue(index), column.DataType);
            }
            rows.Rows.Add(row);
        }
        return rows;
    }

    /// <summary>SQLite stores times as UTC text and booleans as numbers.</summary>
    public static object Convert(object value, Type type)
    {
        if (type == typeof(DateTime))
        {
            return DateTime.Parse((string)value, CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal);
        }
        if (type == typeof(bool)) return System.Convert.ToInt64(value, CultureInfo.InvariantCulture) != 0;
        return System.Convert.ChangeType(value, type, CultureInfo.InvariantCulture);
    }
}
