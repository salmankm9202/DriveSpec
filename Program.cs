using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;

if (OperatingSystem.IsLinux())
    NativeLibrary.SetDllImportResolver(typeof(SQLitePCL.SQLite3Provider_sqlite3).Assembly,
        (name, _, _) => name == "sqlite3" ? NativeLibrary.Load("libsqlite3.so.0") : IntPtr.Zero);
SQLitePCL.raw.SetProvider(new SQLitePCL.SQLite3Provider_sqlite3());
var builder = WebApplication.CreateBuilder(args);
builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = 1_200_000);
builder.Services.AddHttpClient("analytics", client =>
{
    client.BaseAddress = new Uri(builder.Configuration["ANALYZER_URL"] ?? "http://127.0.0.1:8091");
    client.Timeout = TimeSpan.FromSeconds(8);
});
var app = builder.Build();
var database = new SqliteConnectionStringBuilder {
    DataSource = builder.Configuration["DRIVE_DB"] ?? "drivespec.db"
}.ToString();

SqliteConnection Connect()
{
    var db = new SqliteConnection(database);
    db.Open();
    return db;
}
using (var db = Connect())
{
    using var setup = db.CreateCommand();
    setup.CommandText = """
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS runs (
            id INTEGER PRIMARY KEY, label TEXT NOT NULL, created TEXT NOT NULL,
            verdict TEXT NOT NULL, report TEXT NOT NULL, fingerprint TEXT UNIQUE NOT NULL
        );
        """;
    setup.ExecuteNonQuery();
}

app.MapGet("/", () => Results.File(Path.GetFullPath("index.html"), "text/html"));
app.MapGet("/sample.csv", () => Results.File(Path.GetFullPath("sample.csv"), "text/csv", "sample.csv"));

app.MapGet("/api/runs", () =>
{
    using var db = Connect();
    using var cmd = db.CreateCommand();
    cmd.CommandText = "SELECT id,label,created,verdict FROM runs ORDER BY id DESC LIMIT 50";
    using var reader = cmd.ExecuteReader();
    var runs = new List<object>();
    while (reader.Read())
        runs.Add(new { id=reader.GetInt64(0), name=reader.GetString(1),
            created=reader.GetString(2), verdict=reader.GetString(3) });
    return Results.Ok(runs);
});

app.MapGet("/api/runs/{id:long}", (long id, bool? download) =>
{
    using var db = Connect();
    using var cmd = db.CreateCommand();
    cmd.CommandText = "SELECT report FROM runs WHERE id = $id";
    cmd.Parameters.AddWithValue("$id", id);
    if (cmd.ExecuteScalar() is not string json) return Results.NotFound();
    return download == true
        ? Results.File(Encoding.UTF8.GetBytes(json), "application/json", $"run-{id}.json")
        : Results.Text(json, "application/json");
});

app.MapPost("/api/runs", async (RunInput input, IHttpClientFactory clients, CancellationToken ct) =>
{
    if (string.IsNullOrWhiteSpace(input.Name) || input.Name.Length > 80 ||
        string.IsNullOrWhiteSpace(input.Trace) || input.Trace.Length > 1_000_000 ||
        input.Tolerance is <= 0 or > 100 || input.HoldMs is < 1 or > 60000)
        return Results.BadRequest(new { error = "Check name, CSV length, tolerance and hold time." });

    var options = JsonSerializerOptions.Web;
    var payload = JsonSerializer.SerializeToUtf8Bytes(input, options);
    var key = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(payload));
    using var db = Connect();
    using var lookup = db.CreateCommand();
    lookup.CommandText = "SELECT id FROM runs WHERE fingerprint=$key";
    lookup.Parameters.AddWithValue("$key", key);
    if (lookup.ExecuteScalar() is long existing) return Results.Ok(new { id=existing });

    try
    {
        using var content = new ByteArrayContent(payload);
        content.Headers.ContentType = new("application/json");
        using var response = await clients.CreateClient("analytics").PostAsync("/evaluate", content, ct);
        if (response.StatusCode == System.Net.HttpStatusCode.BadRequest)
            return Results.Text(await response.Content.ReadAsStringAsync(ct), "application/json", statusCode:400);
        response.EnsureSuccessStatusCode();
        var result = await response.Content.ReadFromJsonAsync<JsonElement>(ct);
        var created = DateTimeOffset.UtcNow;
        var report = new { input.Name, input.Tolerance, input.HoldMs, created, result };
        using var insert = db.CreateCommand();
        insert.CommandText = """
            INSERT INTO runs(label,created,verdict,report,fingerprint)
            VALUES($name,$created,$verdict,$report,$key)
            ON CONFLICT(fingerprint) DO NOTHING RETURNING id;
            """;
        insert.Parameters.AddWithValue("$key", key);
        insert.Parameters.AddWithValue("$name", input.Name);
        insert.Parameters.AddWithValue("$created", created.ToString("O"));
        insert.Parameters.AddWithValue("$verdict", result.GetProperty("verdict").GetString()!);
        insert.Parameters.AddWithValue("$report", JsonSerializer.Serialize(report, options));
        if (insert.ExecuteScalar() is long id)
            return Results.Created($"/api/runs/{id}", new { id });
        return Results.Ok(new { id=lookup.ExecuteScalar() });
    }
    catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
    {
        return Results.Problem("Analysis service unavailable. Check analyzer.py and retry.",statusCode:503);
    }
});
app.Run();

record RunInput(string Name, string Trace, double Tolerance, int HoldMs);
