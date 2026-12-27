using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.SqlClient;
using Microsoft.Data.Sqlite;
using Xunit;

namespace QueueProof.Reporting.Tests;

/// <summary>
/// The tests use a real SQL Server. QP_MSSQL holds a connection string without a database.
/// The source rows are SIMULATED. Each run makes a new database and drops it at the end.
/// </summary>
public sealed class ReportingFixture : IAsyncLifetime
{
    private const string ApiKey = "test-api-key-with-enough-characters";
    private readonly string _sqlite = Path.Combine(Path.GetTempPath(), $"qp-{Guid.NewGuid():N}.db");
    private WebApplicationFactory<Program>? _app;

    public string ConnectionString { get; private set; } = "";
    public HttpClient Client { get; private set; } = null!;
    public int ImportedRows { get; private set; }

    public async Task InitializeAsync()
    {
        var server = Environment.GetEnvironmentVariable("QP_MSSQL")
            ?? throw new InvalidOperationException("Set QP_MSSQL to a SQL Server connection string. See reporting/README.md.");
        ConnectionString = new SqlConnectionStringBuilder(server) { InitialCatalog = $"qp_test_{Guid.NewGuid():N}"[..30] }.ConnectionString;
        CreateSource(_sqlite);
        ImportedRows = await Database.ImportAsync(_sqlite, ConnectionString);

        Environment.SetEnvironmentVariable("ConnectionStrings__Reporting", ConnectionString);
        Environment.SetEnvironmentVariable("REPORTING_API_KEY", ApiKey);
        _app = new WebApplicationFactory<Program>();
        Client = _app.CreateClient();
        Client.DefaultRequestHeaders.Add("X-Api-Key", ApiKey);
    }

    public HttpClient Anonymous() => _app!.CreateClient();
    public Task<int> ImportAgainAsync() => Database.ImportAsync(_sqlite, ConnectionString);

    public async Task DisposeAsync()
    {
        _app?.Dispose();
        File.Delete(_sqlite);
        SqlConnection.ClearAllPools();
        var builder = new SqlConnectionStringBuilder(ConnectionString);
        var database = builder.InitialCatalog;
        builder.InitialCatalog = "master";
        await using var connection = new SqlConnection(builder.ConnectionString);
        await connection.OpenAsync();
        await using var drop = new SqlCommand(
            $"ALTER DATABASE [{database}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [{database}];", connection);
        await drop.ExecuteNonQueryAsync();
    }

    /// <summary>The columns that the export queries read, with two builds of one workspace.</summary>
    private static void CreateSource(string path)
    {
        using var connection = new SqliteConnection($"Data Source={path};Pooling=False");
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText = """
            CREATE TABLE ranking_runs (id TEXT, workspace_id TEXT, policy_version TEXT, completed_at TEXT);
            CREATE TABLE ranking_items (workspace_id TEXT, ranking_run_id TEXT, task_id TEXT, rank INTEGER, final_score REAL);
            CREATE TABLE task_candidates (id TEXT, workspace_id TEXT, title TEXT);
            CREATE TABLE task_evidence (id TEXT, workspace_id TEXT, task_id TEXT, source_id TEXT);
            CREATE TABLE source_references (id TEXT, workspace_id TEXT, provider TEXT, external_id TEXT, source_timestamp TEXT, metadata_json TEXT);
            CREATE TABLE task_triage (workspace_id TEXT, task_key TEXT, state TEXT, version INTEGER, updated_at TEXT);
            CREATE TABLE action_proposals (id TEXT, workspace_id TEXT, status TEXT, risk_class TEXT, created_at TEXT);
            CREATE TABLE action_approvals (proposal_id TEXT, decided_at TEXT);
            CREATE TABLE action_executions (proposal_id TEXT, status TEXT);
            CREATE TABLE query_runs (id TEXT, workspace_id TEXT, status TEXT, mode TEXT, call_count INTEGER, latency_ms INTEGER, created_at TEXT);

            INSERT INTO ranking_runs VALUES ('run-1','ws','v2','2026-01-01T09:00:00.000Z'), ('run-2','ws','v2','2026-01-02T09:00:00.000Z'),
                                            ('run-x','other','v2','2026-01-02T09:00:00.000Z');
            INSERT INTO task_candidates VALUES ('t1','ws','Task one'), ('t2','ws','Task two'), ('t3','ws','Task one'), ('tx','other','Private');
            INSERT INTO ranking_items VALUES ('ws','run-1','t1',1,40.5), ('ws','run-1','t2',2,20.5), ('ws','run-2','t3',1,70), ('other','run-x','tx',1,99);
            INSERT INTO source_references VALUES
              ('s1','ws','slack','chunk-a','2025-12-30T10:00:00.000Z','{"source_external_id":"SL-1","simulated":true}'),
              ('s2','ws','linear','chunk-b',NULL,'{"source_external_id":"LIN-1"}'),
              ('s3','ws','slack','chunk-c','2025-12-31T10:00:00.000Z','{"source_external_id":"SL-1"}'),
              ('sx','other','github','chunk-x',NULL,'{}');
            INSERT INTO task_evidence VALUES ('e1','ws','t1','s1'), ('e2','ws','t2','s2'), ('e3','ws','t3','s3'), ('ex','other','tx','sx');
            INSERT INTO task_triage VALUES ('ws','k1','done',1,'2026-01-02 10:00:00'), ('ws','k2','open',2,'2026-01-02 11:00:00');
            INSERT INTO action_proposals VALUES ('p1','ws','executed','low','2026-01-02 10:00:00'), ('p2','ws','proposed','low','2026-01-02 10:00:00');
            INSERT INTO action_approvals VALUES ('p1','2026-01-02 10:01:30');
            INSERT INTO action_executions VALUES ('p1','succeeded');
            INSERT INTO query_runs VALUES ('q1','ws','complete','fast',1,100,'2026-01-02 10:00:00'),
                                          ('q2','ws','complete','fast',3,300,'2026-01-02 10:00:00');
            """;
        command.ExecuteNonQuery();
    }
}

public sealed class ReportingTests(ReportingFixture fixture) : IClassFixture<ReportingFixture>
{
    private async Task<JsonElement> Report(string name, string workspace = "ws")
    {
        var json = await fixture.Client.GetStringAsync($"/reports/{name}?workspaceId={workspace}");
        return JsonDocument.Parse(json).RootElement;
    }

    [Fact]
    public async Task Refuses_a_missing_or_wrong_key()
    {
        var client = fixture.Anonymous();
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/reports/queue-builds?workspaceId=ws")).StatusCode);
        client.DefaultRequestHeaders.Add("X-Api-Key", "wrong");
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/reports/")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/health")).StatusCode);
    }

    [Fact]
    public async Task Queue_builds_show_scores_and_the_change_from_the_build_before()
    {
        var report = await Report("queue-builds");
        var rows = report.GetProperty("rows").EnumerateArray().ToArray();
        Assert.Equal(2, rows.Length);
        Assert.Equal(30.5m, rows[0].GetProperty("averageScore").GetDecimal());
        Assert.Equal(JsonValueKind.Null, rows[0].GetProperty("topScoreChange").ValueKind);
        Assert.Equal(29.5m, rows[1].GetProperty("topScoreChange").GetDecimal());
        Assert.Equal("2026-01-01T09:00:00Z", rows[0].GetProperty("builtAt").GetString());
        Assert.True(report.GetProperty("simulated").GetBoolean());
        Assert.NotEqual(JsonValueKind.Null, report.GetProperty("asOf").ValueKind);
        Assert.NotEmpty(report.GetProperty("sources").EnumerateArray());
    }

    [Fact]
    public async Task Evidence_sources_count_records_not_chunks()
    {
        var rows = (await Report("evidence-sources")).GetProperty("rows").EnumerateArray().ToArray();
        var slack = rows.Single(row => row.GetProperty("provider").GetString() == "slack");
        Assert.Equal(2, slack.GetProperty("citations").GetInt32());
        Assert.Equal(1, slack.GetProperty("records").GetInt32());
        Assert.DoesNotContain(rows, row => row.GetProperty("provider").GetString() == "github");
    }

    [Fact]
    public async Task Decisions_report_marks_and_approval_time()
    {
        var row = (await Report("decisions")).GetProperty("rows")[0];
        Assert.Equal(1, row.GetProperty("marksDone").GetInt32());
        Assert.Equal(2, row.GetProperty("proposals").GetInt32());
        Assert.Equal(1, row.GetProperty("executed").GetInt32());
        Assert.Equal(90, row.GetProperty("medianSecondsToApproval").GetDouble());
    }

    [Fact]
    public async Task Retrieval_reports_latency_percentiles()
    {
        var row = (await Report("retrieval")).GetProperty("rows")[0];
        Assert.Equal(2, row.GetProperty("questions").GetInt32());
        Assert.Equal(200, row.GetProperty("p50LatencyMs").GetDouble());
        Assert.Equal(290, row.GetProperty("p95LatencyMs").GetDouble());
    }

    [Fact]
    public async Task One_workspace_never_sees_another()
    {
        var other = await Report("queue-builds", "nobody");
        Assert.Empty(other.GetProperty("rows").EnumerateArray());
        Assert.False(other.GetProperty("simulated").GetBoolean());
    }

    [Fact]
    public async Task Workspace_id_is_data_not_sql()
    {
        var report = await Report("evidence-sources", Uri.EscapeDataString("ws' OR '1'='1"));
        Assert.Empty(report.GetProperty("rows").EnumerateArray());
    }

    [Fact]
    public async Task Rejects_a_request_without_workspace_and_an_unknown_report()
    {
        Assert.Equal(HttpStatusCode.BadRequest, (await fixture.Client.GetAsync("/reports/decisions")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await fixture.Client.GetAsync("/reports/unknown?workspaceId=ws")).StatusCode);
    }

    [Fact]
    public async Task A_second_import_replaces_the_copy_and_does_not_duplicate_it()
    {
        Assert.Equal(fixture.ImportedRows, await fixture.ImportAgainAsync());
        Assert.Equal(2, (await Report("queue-builds")).GetProperty("rows").GetArrayLength());
    }
}
