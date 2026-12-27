# Reporting API (.NET 8, SQL Server)

The app stores its data in SQLite or libSQL. A manager's questions need grouping, percentiles
and window functions over many builds, without load on the app. This service copies the data
into SQL Server and serves four reports.

```
QueueProof SQLite file --import--> SQL Server 2022 --> GET /reports/{name}?workspaceId=...
```

| Report | Content | Source tables |
| --- | --- | --- |
| `queue-builds` | Tasks, average and top score per build, change from the build before (`LAG`) | ranking_runs, ranking_items, task_evidence |
| `evidence-sources` | Citations, distinct records and share per provider | source_references, task_evidence |
| `decisions` | Done marks, approvals, executions, median time to approval | task_triage, action_* |
| `retrieval` | Questions, average calls, p50 and p95 latency (`PERCENTILE_CONT`) | query_runs |

Each response has `asOf` (time of the import), `sources`, and `simulated`.

## Run it

SQL Server 2022 Developer is free for development, not for production. `ACCEPT_EULA=Y` accepts
its licence terms. Set your own passwords. Do not commit them.

```bash
docker run -d --name qp-mssql --memory 2g -e ACCEPT_EULA=Y -e MSSQL_PID=Developer \
  -e MSSQL_MEMORY_LIMIT_MB=1536 -e "MSSQL_SA_PASSWORD=$SA_PASSWORD" \
  -p 127.0.0.1:14333:1433 mcr.microsoft.com/mssql/server:2022-latest

docker build -t qp-reporting reporting

# reporting.env (not committed):
#   ConnectionStrings__Reporting=Server=host.docker.internal,14333;Database=qp_reporting;User Id=sa;Password=...;TrustServerCertificate=True
#   REPORTING_API_KEY=<24 or more random characters>

# `pnpm demo:simulated` writes .data/simulated-3100.db
docker run --rm --env-file reporting.env -v "$PWD/.data:/data:ro" qp-reporting import /data/simulated-3100.db
docker run -d --name qp-reporting --memory 256m --env-file reporting.env -p 127.0.0.1:3170:8080 qp-reporting

curl -H "X-Api-Key: $REPORTING_API_KEY" "http://127.0.0.1:3170/reports/queue-builds?workspaceId=<id>"
```

The workspace id is in the app database: `SELECT id FROM workspaces`.

`TrustServerCertificate=True` is for the local container only.

## Test

The xUnit tests need a real SQL Server. They make their own database and drop it.

```bash
QP_MSSQL="Server=127.0.0.1,14333;User Id=sa;Password=...;TrustServerCertificate=True" \
  dotnet test reporting/tests/QueueProof.Reporting.Tests.csproj
```

## Limits

- The import is a full replace, in one transaction. It is not incremental.
- It reads a SQLite file. For a hosted libSQL database, export a file first (`turso db dump`).
  I did not test that export.
- One API key reads all workspaces. The `workspaceId` parameter is a filter, not an access
  control. Do not give the key to a tenant.
- The import copies task titles. It copies no excerpt, question text, key or token.
