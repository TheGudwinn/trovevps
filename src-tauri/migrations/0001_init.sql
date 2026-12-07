-- Схема совместима с Postgres: uuid в TEXT, даты в ISO-8601 TEXT, json в TEXT.
-- Секретов здесь нет, только secret_ref (запись в системном хранилище).

CREATE TABLE ssh_keys (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    public_key  TEXT,
    fingerprint TEXT,
    secret_ref  TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE servers (
    id             TEXT PRIMARY KEY,
    name           TEXT NOT NULL,
    host           TEXT NOT NULL,
    port           INTEGER NOT NULL DEFAULT 22 CHECK (port BETWEEN 1 AND 65535),
    username       TEXT NOT NULL,
    auth_type      TEXT NOT NULL CHECK (auth_type IN ('key','password','agent')),
    key_id         TEXT REFERENCES ssh_keys(id) ON DELETE SET NULL,
    secret_ref     TEXT,
    jump_server_id TEXT REFERENCES servers(id) ON DELETE SET NULL,
    color          TEXT,
    tags           TEXT NOT NULL DEFAULT '[]',
    last_seen      TEXT,
    created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE known_hosts (
    id          TEXT PRIMARY KEY,
    server_id   TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    key_type    TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    first_seen  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE (server_id, key_type)
);

CREATE TABLE snippets (
    id         TEXT PRIMARY KEY,
    title      TEXT NOT NULL,
    command    TEXT NOT NULL,
    tags       TEXT NOT NULL DEFAULT '[]',
    server_id  TEXT REFERENCES servers(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE bookmarks (
    id         TEXT PRIMARY KEY,
    server_id  TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    path       TEXT NOT NULL,
    title      TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE backup_jobs (
    id               TEXT PRIMARY KEY,
    server_id        TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    name             TEXT NOT NULL,
    kind             TEXT NOT NULL CHECK (kind IN ('restic','tarzst')),
    sources          TEXT NOT NULL DEFAULT '[]',
    excludes         TEXT NOT NULL DEFAULT '[]',
    repo_url         TEXT NOT NULL,
    repo_secret_ref  TEXT,
    db_dumps         TEXT NOT NULL DEFAULT '[]',
    schedule         TEXT,
    retention        TEXT NOT NULL DEFAULT '{}',
    remote_unit_name TEXT,
    enabled          INTEGER NOT NULL DEFAULT 1,
    created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE backup_runs (
    id          TEXT PRIMARY KEY,
    job_id      TEXT NOT NULL REFERENCES backup_jobs(id) ON DELETE CASCADE,
    started_at  TEXT NOT NULL,
    finished_at TEXT,
    status      TEXT NOT NULL,
    bytes       INTEGER,
    snapshot_id TEXT,
    log_tail    TEXT
);

CREATE TABLE tasks (
    id          TEXT PRIMARY KEY,
    kind        TEXT NOT NULL,
    server_id   TEXT REFERENCES servers(id) ON DELETE SET NULL,
    status      TEXT NOT NULL,
    progress    REAL,
    started_at  TEXT NOT NULL,
    finished_at TEXT,
    error       TEXT,
    meta        TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE audit_log (
    id        TEXT PRIMARY KEY,
    ts        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    server_id TEXT,
    action    TEXT NOT NULL,
    target    TEXT,
    params    TEXT NOT NULL DEFAULT '{}',
    result    TEXT NOT NULL,
    error     TEXT
);
CREATE INDEX idx_audit_log_ts ON audit_log(ts DESC);

CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
