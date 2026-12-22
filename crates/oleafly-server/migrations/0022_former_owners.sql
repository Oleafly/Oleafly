CREATE TABLE project_former_owners (
    project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts (id),
    ended_at INTEGER NOT NULL,
    PRIMARY KEY (project_id, account_id)
) STRICT;
