-- SQL Server schema of the reporting copy. Safe to run again.
IF OBJECT_ID('dbo.ranking_run') IS NULL
CREATE TABLE dbo.ranking_run (
    workspace_id   nvarchar(100) NOT NULL,
    run_id         nvarchar(100) NOT NULL PRIMARY KEY,
    policy_version nvarchar(100) NOT NULL,
    completed_at   datetime2(3)  NULL,
    INDEX ix_ranking_run_workspace (workspace_id, completed_at)
);

IF OBJECT_ID('dbo.ranking_item') IS NULL
CREATE TABLE dbo.ranking_item (
    workspace_id nvarchar(100)  NOT NULL,
    run_id       nvarchar(100)  NOT NULL REFERENCES dbo.ranking_run (run_id),
    task_id      nvarchar(100)  NOT NULL,
    position     int            NOT NULL CHECK (position > 0),
    score        decimal(5, 2)  NOT NULL CHECK (score BETWEEN 0 AND 100),
    title        nvarchar(400)  NOT NULL,
    PRIMARY KEY (run_id, task_id)
);

IF OBJECT_ID('dbo.citation') IS NULL
CREATE TABLE dbo.citation (
    workspace_id nvarchar(100) NOT NULL,
    run_id       nvarchar(100) NOT NULL,
    task_id      nvarchar(100) NOT NULL,
    citation_id  nvarchar(100) NOT NULL PRIMARY KEY,
    provider     nvarchar(60)  NOT NULL,
    record_id    nvarchar(400) NOT NULL,
    source_at    datetime2(3)  NULL,
    simulated    bit           NOT NULL,
    INDEX ix_citation_workspace (workspace_id, provider)
);

IF OBJECT_ID('dbo.triage') IS NULL
CREATE TABLE dbo.triage (
    workspace_id nvarchar(100) NOT NULL,
    task_key     nvarchar(100) NOT NULL,
    state        nvarchar(20)  NOT NULL,
    version      int           NOT NULL,
    updated_at   datetime2(3)  NULL,
    PRIMARY KEY (workspace_id, task_key)
);

IF OBJECT_ID('dbo.proposal') IS NULL
CREATE TABLE dbo.proposal (
    workspace_id     nvarchar(100) NOT NULL,
    proposal_id      nvarchar(100) NOT NULL PRIMARY KEY,
    status           nvarchar(30)  NOT NULL,
    risk_class       nvarchar(30)  NOT NULL,
    created_at       datetime2(3)  NULL,
    decided_at       datetime2(3)  NULL,
    execution_status nvarchar(30)  NULL,
    INDEX ix_proposal_workspace (workspace_id)
);

IF OBJECT_ID('dbo.query_run') IS NULL
CREATE TABLE dbo.query_run (
    workspace_id nvarchar(100) NOT NULL,
    query_id     nvarchar(100) NOT NULL PRIMARY KEY,
    status       nvarchar(30)  NOT NULL,
    mode         nvarchar(30)  NOT NULL,
    call_count   int           NOT NULL,
    latency_ms   int           NOT NULL,
    created_at   datetime2(3)  NULL,
    INDEX ix_query_run_workspace (workspace_id)
);

IF OBJECT_ID('dbo.import_log') IS NULL
CREATE TABLE dbo.import_log (
    imported_at datetime2(3) NOT NULL,
    row_count   int          NOT NULL
);
