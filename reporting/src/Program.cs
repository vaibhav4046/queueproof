using System.Security.Cryptography;
using System.Text;
using QueueProof.Reporting;

var builder = WebApplication.CreateBuilder(args);
var connectionString = builder.Configuration.GetConnectionString("Reporting")
    ?? throw new InvalidOperationException("Set ConnectionStrings__Reporting.");

// `import <queueproof.db>` copies the data and exits. No web server starts.
if (args is ["import", var sqlitePath])
{
    var rows = await Database.ImportAsync(sqlitePath, connectionString);
    Console.WriteLine($"Imported {rows} rows.");
    return;
}

var apiKey = builder.Configuration["REPORTING_API_KEY"] ?? "";
if (apiKey.Length < 24) throw new InvalidOperationException("Set REPORTING_API_KEY to at least 24 characters.");
var expected = SHA256.HashData(Encoding.UTF8.GetBytes(apiKey));

var app = builder.Build();
await Database.EnsureSchemaAsync(connectionString);

app.MapGet("/health", () => Results.Ok(new { ok = true }));

var reports = app.MapGroup("/reports").AddEndpointFilter(async (context, next) =>
{
    var given = context.HttpContext.Request.Headers["X-Api-Key"].ToString();
    // Compare hashes in constant time, so the response time shows nothing about the key.
    return CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(given)), expected)
        ? await next(context)
        : Results.Unauthorized();
});

reports.MapGet("/", () => Results.Ok(new { reports = Reports.Names }));
reports.MapGet("/{name}", async (string name, string? workspaceId, CancellationToken cancel) =>
{
    if (string.IsNullOrWhiteSpace(workspaceId) || workspaceId.Length > 100)
        return Results.BadRequest(new { error = "Send workspaceId." });
    var report = await Reports.RunAsync(name, workspaceId, connectionString, cancel);
    return report is null ? Results.NotFound() : Results.Ok(report);
});

app.Run();

public partial class Program;
