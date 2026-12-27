using Microsoft.Data.SqlClient;

namespace QueueProof.Reporting;

/// <summary>A report with its provenance: the source tables and the time of the copy.</summary>
public sealed record Report(
    string Name,
    DateTime? AsOf,
    IReadOnlyList<string> Sources,
    bool Simulated,
    IReadOnlyList<Dictionary<string, object?>> Rows);

public static class Reports
{
    private sealed record Definition(string[] Sources, string Sql);

    private static readonly Dictionary<string, Definition> All = new()
    {
        // Each queue build, with the change of the top score against the build before it.
        ["queue-builds"] = new(["ranking_runs", "ranking_items", "task_evidence"], """
            WITH build AS (
                SELECT r.run_id, r.completed_at,
                       COUNT(i.task_id) AS tasks,
                       CAST(AVG(i.score) AS decimal(5, 2)) AS averageScore,
                       MAX(i.score) AS topScore
                FROM dbo.ranking_run r
                LEFT JOIN dbo.ranking_item i ON i.run_id = r.run_id
                WHERE r.workspace_id = @workspace
                GROUP BY r.run_id, r.completed_at
            )
            SELECT b.completed_at AS builtAt, b.tasks, b.averageScore, b.topScore,
                   b.topScore - LAG(b.topScore) OVER (ORDER BY b.completed_at) AS topScoreChange,
                   (SELECT COUNT(*) FROM dbo.citation c WHERE c.run_id = b.run_id) AS citations
            FROM build b
            ORDER BY b.completed_at;
            """),

        // Which sources the queue really cites.
        ["evidence-sources"] = new(["source_references", "task_evidence"], """
            SELECT provider,
                   COUNT(*) AS citations,
                   COUNT(DISTINCT record_id) AS records,
                   MIN(source_at) AS oldestRecordAt,
                   MAX(source_at) AS newestRecordAt,
                   CAST(100.0 * COUNT(*) / SUM(COUNT(*)) OVER () AS decimal(5, 1)) AS sharePercent
            FROM dbo.citation
            WHERE workspace_id = @workspace
            GROUP BY provider
            ORDER BY citations DESC, provider;
            """),

        // What people did with the queue: marks, and external changes.
        ["decisions"] = new(["task_triage", "action_proposals", "action_approvals", "action_executions"], """
            SELECT
                (SELECT COUNT(*) FROM dbo.triage WHERE workspace_id = @workspace AND state = 'done') AS marksDone,
                (SELECT COUNT(*) FROM dbo.triage WHERE workspace_id = @workspace AND state = 'open') AS marksReopened,
                (SELECT COUNT(*) FROM dbo.proposal WHERE workspace_id = @workspace) AS proposals,
                (SELECT COUNT(*) FROM dbo.proposal WHERE workspace_id = @workspace AND decided_at IS NOT NULL) AS approved,
                (SELECT COUNT(*) FROM dbo.proposal WHERE workspace_id = @workspace AND execution_status = 'succeeded') AS executed,
                (SELECT COUNT(*) FROM dbo.proposal WHERE workspace_id = @workspace AND execution_status = 'failed') AS failed,
                (SELECT TOP 1 PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY DATEDIFF(second, created_at, decided_at)) OVER ()
                 FROM dbo.proposal WHERE workspace_id = @workspace AND decided_at IS NOT NULL) AS medianSecondsToApproval;
            """),

        // Questions asked, and how long retrieval took.
        ["retrieval"] = new(["query_runs"], """
            SELECT DISTINCT status,
                   COUNT(*) OVER (PARTITION BY status) AS questions,
                   AVG(CAST(call_count AS decimal(9, 2))) OVER (PARTITION BY status) AS averageCalls,
                   PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY latency_ms) OVER (PARTITION BY status) AS p50LatencyMs,
                   PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY latency_ms) OVER (PARTITION BY status) AS p95LatencyMs
            FROM dbo.query_run
            WHERE workspace_id = @workspace
            ORDER BY status;
            """),
    };

    public static IReadOnlyCollection<string> Names => All.Keys;

    public static async Task<Report?> RunAsync(string name, string workspaceId, string connectionString, CancellationToken cancel)
    {
        if (!All.TryGetValue(name, out var definition)) return null;
        await using var connection = new SqlConnection(connectionString);
        await connection.OpenAsync(cancel);

        await using var meta = new SqlCommand("""
            SELECT (SELECT MAX(imported_at) FROM dbo.import_log),
                   CAST(CASE WHEN EXISTS (SELECT 1 FROM dbo.citation WHERE workspace_id = @workspace AND simulated = 1)
                             THEN 1 ELSE 0 END AS bit);
            """, connection);
        meta.Parameters.AddWithValue("@workspace", workspaceId);
        DateTime? asOf;
        bool simulated;
        await using (var reader = await meta.ExecuteReaderAsync(cancel))
        {
            await reader.ReadAsync(cancel);
            asOf = reader.IsDBNull(0) ? null : Utc(reader.GetDateTime(0));
            simulated = reader.GetBoolean(1);
        }

        await using var command = new SqlCommand(definition.Sql, connection);
        command.Parameters.AddWithValue("@workspace", workspaceId);
        var rows = new List<Dictionary<string, object?>>();
        await using var result = await command.ExecuteReaderAsync(cancel);
        while (await result.ReadAsync(cancel))
        {
            var row = new Dictionary<string, object?>();
            for (var index = 0; index < result.FieldCount; index++)
            {
                var value = result.IsDBNull(index) ? null : result.GetValue(index);
                row[result.GetName(index)] = value is DateTime time ? Utc(time) : value;
            }
            rows.Add(row);
        }
        return new Report(name, asOf, definition.Sources, simulated, rows);
    }

    private static DateTime Utc(DateTime value) => DateTime.SpecifyKind(value, DateTimeKind.Utc);
}
