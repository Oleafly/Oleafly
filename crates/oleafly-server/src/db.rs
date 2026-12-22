use std::collections::VecDeque;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::Path;
use std::str::FromStr;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use oleafly_collab_protocol::ids::ServerId;
use rusqlite::{Connection, OpenFlags, OptionalExtension, Transaction, TransactionBehavior};

use crate::error::ServerError;

pub const SCHEMA_VERSION: i64 = 22;
pub const SERVER_ID_KEY: &str = "server_id";
pub const SETUP_CODE_HASH_KEY: &str = "setup_code_hash";
const MIGRATIONS: [&str; 22] = [
    include_str!("../migrations/0001_core.sql"),
    include_str!("../migrations/0002_projects.sql"),
    include_str!("../migrations/0003_email.sql"),
    include_str!("../migrations/0004_comments.sql"),
    include_str!("../migrations/0005_snapshot_blobs.sql"),
    include_str!("../migrations/0006_access_log.sql"),
    include_str!("../migrations/0007_guests.sql"),
    include_str!("../migrations/0008_sign_in_links.sql"),
    include_str!("../migrations/0009_peer_bindings.sql"),
    include_str!("../migrations/0010_storage_cleanup.sql"),
    include_str!("../migrations/0011_mention_emails.sql"),
    include_str!("../migrations/0012_device_code_network.sql"),
    include_str!("../migrations/0013_project_sizes.sql"),
    include_str!("../migrations/0014_comment_rechecks.sql"),
    include_str!("../migrations/0015_review_roles.sql"),
    include_str!("../migrations/0016_public_service.sql"),
    include_str!("../migrations/0017_project_outputs.sql"),
    include_str!("../migrations/0018_web_sessions.sql"),
    include_str!("../migrations/0019_published_notes.sql"),
    include_str!("../migrations/0020_chat_mentions.sql"),
    include_str!("../migrations/0021_role_rechecks.sql"),
    include_str!("../migrations/0022_former_owners.sql"),
];

const READERS: usize = 4;
const BEFORE_UPGRADE: &str = "before-upgrade";

const GROUP_LIMIT: usize = 64;

#[derive(Clone)]
pub struct Db {
    connection: Arc<Mutex<Connection>>,
    readers: Arc<[Mutex<Connection>]>,
    next_reader: Arc<AtomicUsize>,
    grouped: Arc<Grouped>,
}

pub struct Written<T> {
    pub value: T,
    pub then: Option<Box<dyn FnOnce() + Send>>,
}

impl<T> Written<T> {
    pub fn now(value: T) -> Written<T> {
        Written { value, then: None }
    }
}

type Finish = Box<dyn FnOnce(Result<(), &str>) + Send>;
type GroupedWrite = Box<dyn FnOnce(&mut Transaction<'_>) -> Finish + Send>;

#[derive(Default)]
struct Grouped {
    waiting: Mutex<Waiting>,
    commits: AtomicU64,
}

#[derive(Default)]
struct Waiting {
    writes: VecDeque<GroupedWrite>,
    draining: bool,
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn in_savepoint<T>(
    transaction: &mut Transaction<'_>,
    write: impl FnOnce(&Connection) -> Result<T, ServerError>,
) -> Result<T, ServerError> {
    let savepoint = transaction.savepoint()?;
    let value = write(&savepoint)?;
    savepoint.commit()?;
    Ok(value)
}

fn open_reader(path: &Path) -> Result<Mutex<Connection>, ServerError> {
    let connection = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    connection.busy_timeout(Duration::from_secs(5))?;
    connection.execute_batch("PRAGMA foreign_keys = ON; PRAGMA query_only = ON;")?;
    Ok(Mutex::new(connection))
}

impl Db {
    pub fn open(path: &Path) -> Result<Db, ServerError> {
        if let Some(parent) = path
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
        {
            std::fs::create_dir_all(parent).map_err(|error| {
                ServerError::Internal(format!("could not create {}: {error}", parent.display()))
            })?;
        }
        let connection = Connection::open(path)?;
        connection.busy_timeout(Duration::from_secs(5))?;
        let mode: String =
            connection.query_row("PRAGMA journal_mode = WAL", [], |row| row.get(0))?;
        if !mode.eq_ignore_ascii_case("wal") {
            return Err(ServerError::Internal(format!(
                "SQLite kept journal mode {mode} for {} instead of WAL",
                path.display()
            )));
        }
        copy_before_upgrading(&connection, path);
        let mut db = Db::prepare(connection)?;
        db.readers = (0..READERS)
            .map(|_| open_reader(path))
            .collect::<Result<Vec<_>, _>>()?
            .into();
        Ok(db)
    }

    pub fn open_in_memory() -> Result<Db, ServerError> {
        Db::prepare(Connection::open_in_memory()?)
    }

    fn prepare(mut connection: Connection) -> Result<Db, ServerError> {
        connection.execute_batch("PRAGMA foreign_keys = ON;")?;
        migrate(&mut connection)?;
        Ok(Db {
            connection: Arc::new(Mutex::new(connection)),
            readers: Vec::new().into(),
            next_reader: Arc::new(AtomicUsize::new(0)),
            grouped: Arc::new(Grouped::default()),
        })
    }

    pub async fn write_grouped<T, F>(&self, write: F) -> Result<T, ServerError>
    where
        T: Send + 'static,
        F: FnOnce(&Connection) -> Result<Written<T>, ServerError> + Send + 'static,
    {
        let (done, outcome) = tokio::sync::oneshot::channel();
        let grouped: GroupedWrite = Box::new(move |transaction| {
            let written = in_savepoint(transaction, write);
            Box::new(move |committed: Result<(), &str>| {
                let result = match (written, committed) {
                    (Ok(written), Ok(())) => {
                        if let Some(then) = written.then {
                            then();
                        }
                        Ok(written.value)
                    }
                    (Ok(_), Err(failed)) => Err(ServerError::Internal(format!(
                        "the database could not commit a change: {failed}"
                    ))),
                    (Err(error), _) => Err(error),
                };
                let _ = done.send(result);
            })
        });
        let start = {
            let mut waiting = locked(&self.grouped.waiting);
            waiting.writes.push_back(grouped);
            !std::mem::replace(&mut waiting.draining, true)
        };
        if start {
            let db = self.clone();
            tokio::task::spawn_blocking(move || db.drain_grouped());
        }
        outcome.await.map_err(|_| {
            ServerError::Internal("the database dropped a change before storing it".to_string())
        })?
    }

    fn drain_grouped(&self) {
        loop {
            let mut connection = locked(&self.connection);
            let writes: Vec<GroupedWrite> = {
                let mut waiting = locked(&self.grouped.waiting);
                if waiting.writes.is_empty() {
                    waiting.draining = false;
                    return;
                }
                let count = waiting.writes.len().min(GROUP_LIMIT);
                waiting.writes.drain(..count).collect()
            };
            let mut transaction = match connection.transaction() {
                Ok(transaction) => transaction,
                Err(error) => {
                    tracing::warn!("Could not start storing {} changes: {error}", writes.len());
                    continue;
                }
            };
            let finishes: Vec<Finish> = writes
                .into_iter()
                .filter_map(|write| catch_unwind(AssertUnwindSafe(|| write(&mut transaction))).ok())
                .collect();
            let committed = transaction.commit().map_err(|error| error.to_string());
            self.grouped.commits.fetch_add(1, Ordering::SeqCst);
            for finish in finishes {
                let outcome = committed.as_ref().map(|_| ()).map_err(String::as_str);
                let _ = catch_unwind(AssertUnwindSafe(|| finish(outcome)));
            }
        }
    }

    #[cfg(any(test, feature = "test-support"))]
    pub fn grouped_commits(&self) -> u64 {
        self.grouped.commits.load(Ordering::SeqCst)
    }

    #[cfg(any(test, feature = "test-support"))]
    pub fn waiting_writes(&self) -> usize {
        locked(&self.grouped.waiting).writes.len()
    }

    pub fn has_readers(&self) -> bool {
        !self.readers.is_empty()
    }

    pub async fn read<T, F>(&self, f: F) -> Result<T, ServerError>
    where
        T: Send + 'static,
        F: FnOnce(&Connection) -> Result<T, ServerError> + Send + 'static,
    {
        if self.readers.is_empty() {
            return self.call(move |conn| in_one_read(conn, f)).await;
        }
        let readers = Arc::clone(&self.readers);
        let first = self.next_reader.fetch_add(1, Ordering::Relaxed) % readers.len();
        tokio::task::spawn_blocking(move || {
            let free = (0..readers.len())
                .map(|offset| (first + offset) % readers.len())
                .find_map(|index| readers[index].try_lock().ok());
            let mut guard = match free {
                Some(guard) => guard,
                None => readers[first]
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner),
            };
            in_one_read(&mut guard, f)
        })
        .await
        .map_err(|error| ServerError::Internal(format!("database task failed: {error}")))?
    }

    pub async fn call<T, F>(&self, f: F) -> Result<T, ServerError>
    where
        T: Send + 'static,
        F: FnOnce(&mut Connection) -> Result<T, ServerError> + Send + 'static,
    {
        let connection = Arc::clone(&self.connection);
        tokio::task::spawn_blocking(move || {
            let mut guard = connection.lock().unwrap_or_else(PoisonError::into_inner);
            f(&mut guard)
        })
        .await
        .map_err(|error| ServerError::Internal(format!("database task failed: {error}")))?
    }
}

fn in_one_read<T>(
    conn: &mut Connection,
    f: impl FnOnce(&Connection) -> Result<T, ServerError>,
) -> Result<T, ServerError> {
    let transaction = conn.transaction_with_behavior(TransactionBehavior::Deferred)?;
    f(&transaction)
}

fn upgrade_copy(path: &Path) -> Option<std::path::PathBuf> {
    let name = path.file_name()?.to_str()?;
    Some(path.with_file_name(format!("{name}.{BEFORE_UPGRADE}")))
}

fn copy_before_upgrading(connection: &Connection, path: &Path) {
    let Ok(current) = connection.query_row("PRAGMA user_version", [], |row| row.get::<_, i64>(0))
    else {
        return;
    };
    let known = i64::try_from(MIGRATIONS.len()).unwrap_or(i64::MAX);
    if current == 0 || current >= known {
        return;
    }
    let Some(copy) = upgrade_copy(path) else {
        tracing::warn!(
            "Could not copy the database before upgrading it from schema version {current} to {known}, because its file name {} is not plain text. Back it up yourself before going back to an earlier Oleafly Server.",
            path.display()
        );
        return;
    };
    let partial = copy.with_file_name(format!(
        "{}.partial",
        copy.file_name()
            .and_then(|name| name.to_str())
            .unwrap_or_default()
    ));
    let _ = std::fs::remove_file(&partial);
    let copied = partial
        .to_str()
        .ok_or_else(|| "the copy's path is not plain text".to_string())
        .and_then(|target| {
            connection
                .execute("VACUUM INTO ?1", [target])
                .map_err(|error| error.to_string())
        })
        .and_then(|_| std::fs::rename(&partial, &copy).map_err(|error| error.to_string()));
    match copied {
        Ok(()) => tracing::info!(
            "Copied the database at schema version {current} to {} before upgrading it to version {known}. To go back to the earlier Oleafly Server, stop this one and put that copy in place of {}.",
            copy.display(),
            path.display()
        ),
        Err(error) => {
            let _ = std::fs::remove_file(&partial);
            tracing::warn!(
                "Could not copy the database to {} before upgrading it from schema version {current} to {known}: {error}. Back it up yourself before going back to an earlier Oleafly Server.",
                copy.display()
            );
        }
    }
}

fn migrate(connection: &mut Connection) -> Result<(), ServerError> {
    let current: i64 = connection.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    let known = i64::try_from(MIGRATIONS.len()).unwrap_or(i64::MAX);
    if current > known {
        return Err(ServerError::Internal(format!(
            "the database schema version {current} is newer than this Oleafly Server understands ({known}). Install a newer Oleafly Server or restore a backup."
        )));
    }
    let applied = usize::try_from(current).unwrap_or(0);
    if applied >= MIGRATIONS.len() {
        return Ok(());
    }
    let enforced: bool = connection.query_row("PRAGMA foreign_keys", [], |row| row.get(0))?;
    connection.execute_batch("PRAGMA foreign_keys = OFF;")?;
    let migrated = apply_migrations(connection, applied);
    if enforced {
        connection.execute_batch("PRAGMA foreign_keys = ON;")?;
    }
    migrated
}

fn apply_migrations(connection: &mut Connection, applied: usize) -> Result<(), ServerError> {
    for (index, sql) in MIGRATIONS.iter().enumerate().skip(applied) {
        let transaction = connection.transaction()?;
        transaction.execute_batch(sql)?;
        let broken: Option<String> = transaction
            .query_row("PRAGMA foreign_key_check", [], |row| row.get(0))
            .optional()?;
        if let Some(table) = broken {
            return Err(ServerError::Internal(format!(
                "migration {} left a row in {table} pointing at nothing",
                index + 1
            )));
        }
        transaction.execute_batch(&format!("PRAGMA user_version = {};", index + 1))?;
        transaction.commit()?;
    }
    Ok(())
}

pub fn server_id(conn: &Connection) -> Result<ServerId, ServerError> {
    if let Some(stored) = meta_get(conn, SERVER_ID_KEY)? {
        return parse_id(&stored);
    }
    let id = ServerId::new_v7();
    meta_set(conn, SERVER_ID_KEY, &id.to_string())?;
    Ok(id)
}

pub fn meta_get(conn: &Connection, key: &str) -> Result<Option<String>, ServerError> {
    Ok(conn
        .query_row(
            "SELECT value FROM server_meta WHERE key = ?1",
            [key],
            |row| row.get(0),
        )
        .optional()?)
}

pub fn meta_set(conn: &Connection, key: &str, value: &str) -> Result<(), ServerError> {
    conn.execute(
        "INSERT INTO server_meta (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        [key, value],
    )?;
    Ok(())
}

pub fn meta_delete(conn: &Connection, key: &str) -> Result<(), ServerError> {
    conn.execute("DELETE FROM server_meta WHERE key = ?1", [key])?;
    Ok(())
}

pub fn parse_id<T: FromStr>(text: &str) -> Result<T, ServerError> {
    text.parse::<T>()
        .map_err(|_| ServerError::Internal(format!("stored id {text} is not canonical")))
}

pub fn is_unique_violation(error: &rusqlite::Error) -> bool {
    matches!(
        error,
        rusqlite::Error::SqliteFailure(failure, _)
            if failure.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE
                || failure.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_PRIMARYKEY
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::params;

    const TABLES: [&str; 36] = [
        "access_tokens",
        "account_emails",
        "account_uploads",
        "accounts",
        "allowlist",
        "auth_codes",
        "comment_rechecks",
        "device_authorizations",
        "devices",
        "domain_rules",
        "email_link_tokens",
        "email_preferences",
        "guest_invitations",
        "identities",
        "mention_emails",
        "mention_scans",
        "nonces",
        "pending_auth",
        "pending_removals",
        "project_access_log",
        "project_blobs",
        "project_former_owners",
        "project_grants",
        "project_outputs",
        "project_peers",
        "project_removals",
        "project_snapshots",
        "project_updates",
        "projects",
        "published_notes",
        "refresh_tokens",
        "security_log",
        "server_meta",
        "settings",
        "sign_in_throttle",
        "web_sessions",
    ];

    const INDEXES: [&str; 34] = [
        "access_tokens_device",
        "access_tokens_expires",
        "account_emails_email",
        "accounts_role_status",
        "allowlist_bound_account",
        "auth_codes_expires",
        "device_authorizations_expires",
        "devices_account",
        "email_link_tokens_expires",
        "email_link_tokens_pending",
        "guest_invitations_email",
        "guest_invitations_inviter",
        "guest_invitations_open",
        "guest_invitations_project",
        "identities_account",
        "mention_emails_waiting",
        "nonces_expires",
        "pending_auth_expires",
        "project_access_log_device",
        "project_access_log_last_at",
        "project_access_log_project",
        "project_blobs_hash",
        "project_blobs_used",
        "project_grants_account",
        "project_outputs_hash",
        "projects_owner",
        "projects_status",
        "refresh_tokens_device",
        "refresh_tokens_expires",
        "refresh_tokens_family",
        "security_log_at",
        "sign_in_throttle_expires",
        "web_sessions_account",
        "web_sessions_expires",
    ];

    fn names(conn: &Connection, kind: &str) -> Vec<String> {
        let mut statement = conn
            .prepare("SELECT name FROM sqlite_master WHERE type = ?1 AND name NOT LIKE 'sqlite_%' ORDER BY name")
            .unwrap();
        statement
            .query_map([kind], |row| row.get(0))
            .unwrap()
            .collect::<Result<Vec<String>, _>>()
            .unwrap()
    }

    fn version(conn: &Connection) -> i64 {
        conn.query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap()
    }

    fn count(conn: &Connection, table: &str) -> i64 {
        conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
            row.get(0)
        })
        .unwrap()
    }

    #[test]
    fn schema_version_matches_the_migration_list() {
        assert_eq!(SCHEMA_VERSION, i64::try_from(MIGRATIONS.len()).unwrap());
    }

    #[test]
    fn every_update_in_a_migration_names_the_rows_it_changes() {
        for (index, sql) in MIGRATIONS.iter().enumerate() {
            for statement in sql.split(';') {
                let words = statement
                    .split_whitespace()
                    .map(str::to_uppercase)
                    .collect::<Vec<_>>();
                if words.first().map(String::as_str) == Some("UPDATE") {
                    assert!(
                        words.iter().any(|word| word == "WHERE"),
                        "migration {} changes every row: {}",
                        index + 1,
                        statement.trim()
                    );
                }
            }
        }
    }

    fn migrated_to(conn: &mut Connection, version: usize) {
        for (index, sql) in MIGRATIONS.iter().enumerate().take(version) {
            conn.execute_batch(sql).unwrap();
            conn.execute_batch(&format!("PRAGMA user_version = {};", index + 1))
                .unwrap();
        }
    }

    #[test]
    fn project_sizes_start_from_what_is_stored_and_follow_every_write() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migrated_to(&mut conn, 12);
        conn.execute_batch(
            "INSERT INTO accounts (id, display_name, server_role, created_at, updated_at) VALUES ('a1', 'Ada', 'member', 1, 1);
             INSERT INTO projects (id, owner_account, title, status, created_at) VALUES ('p1', 'a1', 'Thesis', 'active', 1), ('p2', 'a1', 'Notes', 'active', 1);
             INSERT INTO project_updates (project_id, seq, batch_id, device_id, account_id, envelope, created_at) VALUES ('p1', 1, 'b1', 'd1', 'a1', zeroblob(100), 1), ('p1', 2, 'b2', 'd1', 'a1', zeroblob(50), 1);
             INSERT INTO project_blobs (project_id, hash, size, used_at) VALUES ('p1', 'h1', 10, 1), ('p1', 'h2', 20, 1);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        let sizes = |conn: &Connection, project: &str| -> (i64, i64) {
            conn.query_row(
                "SELECT log_bytes, file_bytes FROM projects WHERE id = ?1",
                [project],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap()
        };
        assert_eq!(sizes(&conn, "p1"), (150, 30));
        assert_eq!(sizes(&conn, "p2"), (0, 0));
        conn.execute_batch(
            "INSERT INTO project_updates (project_id, seq, batch_id, device_id, account_id, envelope, created_at) VALUES ('p1', 3, 'b3', 'd1', 'a1', zeroblob(25), 1);
             INSERT INTO project_blobs (project_id, hash, size, used_at) VALUES ('p1', 'h3', 5, 1) ON CONFLICT (project_id, hash) DO UPDATE SET used_at = excluded.used_at;
             INSERT INTO project_blobs (project_id, hash, size, used_at) VALUES ('p1', 'h1', 10, 2) ON CONFLICT (project_id, hash) DO UPDATE SET used_at = excluded.used_at;",
        )
        .unwrap();
        assert_eq!(sizes(&conn, "p1"), (175, 35));
        conn.execute_batch(
            "DELETE FROM project_updates WHERE project_id = 'p1' AND seq <= 2;
             DELETE FROM project_blobs WHERE project_id = 'p1' AND hash = 'h2';",
        )
        .unwrap();
        assert_eq!(sizes(&conn, "p1"), (25, 15));
        conn.execute("DELETE FROM projects WHERE id = 'p1'", [])
            .unwrap();
        assert_eq!(count(&conn, "project_updates"), 0);
    }

    #[test]
    fn an_older_database_upgrades_with_every_grant_accepted_and_every_file_marked_used() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migrated_to(&mut conn, 5);
        conn.execute_batch(
            "INSERT INTO accounts (id, display_name, server_role, created_at, updated_at) VALUES ('a1', 'Ada', 'member', 1, 1), ('a2', 'Bo', 'member', 1, 1);
             INSERT INTO projects (id, owner_account, title, status, created_at) VALUES ('p1', 'a1', 'Thesis', 'active', 1);
             INSERT INTO project_grants (project_id, account_id, role, granted_at) VALUES ('p1', 'a1', 'owner', 100), ('p1', 'a2', 'editor', 250);
             INSERT INTO project_blobs (project_id, hash, size) VALUES ('p1', 'h1', 10), ('p1', 'h2', 20);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        assert_eq!(version(&conn), SCHEMA_VERSION);
        let unaccepted: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM project_grants WHERE accepted_at IS NULL OR accepted_at != granted_at",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(unaccepted, 0);
        let unused: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM project_blobs WHERE used_at <= 0",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(unused, 0);
        assert_eq!(count(&conn, "project_blobs"), 2);
    }

    #[test]
    fn an_older_database_keeps_its_projects_grants_and_invitations_and_takes_the_review_roles() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migrated_to(&mut conn, 14);
        conn.execute_batch(
            "INSERT INTO accounts (id, display_name, server_role, created_at, updated_at) VALUES ('a1', 'Ada', 'member', 1, 1), ('a2', 'Bo', 'member', 1, 1);
             INSERT INTO projects (id, owner_account, title, status, created_at, link_sharing, link_role, head_seq, comments_enabled, access_log, peers_known) VALUES ('p1', 'a1', 'Thesis', 'active', 1, 1, 'editor', 7, 0, 1, 1);
             INSERT INTO project_grants (project_id, account_id, role, granted_at, granted_by, accepted_at) VALUES ('p1', 'a1', 'owner', 1, NULL, 1), ('p1', 'a2', 'viewer', 2, 'a1', 3);
             INSERT INTO guest_invitations (id, project_id, email, role, invited_by, status, created_at, expires_at) VALUES ('g1', 'p1', 'guest@uni.edu', 'viewer', 'a1', 'invited', 1, 99);
             INSERT INTO project_updates (project_id, seq, batch_id, device_id, account_id, envelope, created_at) VALUES ('p1', 1, 'b1', 'd1', 'a1', zeroblob(40), 1);
             INSERT INTO project_blobs (project_id, hash, size, used_at) VALUES ('p1', 'h1', 10, 1);",
        )
        .unwrap();
        migrate(&mut conn).unwrap();
        assert_eq!(version(&conn), SCHEMA_VERSION);
        let project: (String, i64, i64, i64, i64, i64, i64) = conn
            .query_row(
                "SELECT link_role, head_seq, comments_enabled, access_log, peers_known, log_bytes, file_bytes FROM projects WHERE id = 'p1'",
                [],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                    ))
                },
            )
            .unwrap();
        assert_eq!(project, ("editor".to_string(), 7, 0, 1, 1, 40, 10));
        let grant: (String, String, i64) = conn
            .query_row(
                "SELECT role, granted_by, accepted_at FROM project_grants WHERE account_id = 'a2'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(grant, ("viewer".to_string(), "a1".to_string(), 3));
        assert_eq!(count(&conn, "guest_invitations"), 1);
        conn.execute_batch(
            "UPDATE project_grants SET role = 'reviewer' WHERE account_id = 'a2';
             UPDATE projects SET link_role = 'commenter' WHERE id = 'p1';
             INSERT INTO guest_invitations (id, project_id, email, role, invited_by, status, created_at, expires_at) VALUES ('g2', 'p1', 'other@uni.edu', 'reviewer', 'a1', 'invited', 1, 99);",
        )
        .unwrap();
        assert!(conn
            .execute(
                "UPDATE project_grants SET role = 'auditor' WHERE account_id = 'a2'",
                []
            )
            .is_err());
        assert!(conn
            .execute(
                "UPDATE projects SET link_role = 'owner' WHERE id = 'p1'",
                []
            )
            .is_err());
        conn.execute_batch(
            "INSERT INTO project_updates (project_id, seq, batch_id, device_id, account_id, envelope, created_at) VALUES ('p1', 2, 'b2', 'd1', 'a1', zeroblob(5), 1);
             INSERT INTO project_blobs (project_id, hash, size, used_at) VALUES ('p1', 'h2', 3, 1);",
        )
        .unwrap();
        let sizes: (i64, i64) = conn
            .query_row(
                "SELECT log_bytes, file_bytes FROM projects WHERE id = 'p1'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(sizes, (45, 13));
        let enforced: bool = conn
            .query_row("PRAGMA foreign_keys", [], |row| row.get(0))
            .unwrap();
        assert!(enforced);
        let integrity: String = conn
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .unwrap();
        assert_eq!(integrity, "ok");
        conn.execute("DELETE FROM projects WHERE id = 'p1'", [])
            .unwrap();
        for table in [
            "project_grants",
            "guest_invitations",
            "project_updates",
            "project_blobs",
        ] {
            assert_eq!(count(&conn, table), 0, "{table}");
        }
    }

    #[test]
    fn a_new_database_migrates_with_no_rows_left_unfilled() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate(&mut conn).unwrap();
        assert_eq!(version(&conn), SCHEMA_VERSION);
        assert_eq!(count(&conn, "project_grants"), 0);
        assert_eq!(count(&conn, "project_blobs"), 0);
    }

    #[tokio::test]
    async fn a_new_database_has_every_table_and_index() {
        let db = Db::open_in_memory().unwrap();
        db.call(|conn| {
            assert_eq!(version(conn), SCHEMA_VERSION);
            assert_eq!(names(conn, "table"), TABLES);
            assert_eq!(names(conn, "index"), INDEXES);
            Ok(())
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn reopening_a_file_database_keeps_the_schema_wal_mode_and_server_id() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory
            .path()
            .join("nested")
            .join("oleafly-server.sqlite3");
        let first = Db::open(&path).unwrap();
        let id = first.call(|conn| server_id(conn)).await.unwrap();
        drop(first);
        let second = Db::open(&path).unwrap();
        let (again, mode, schema) = second
            .call(|conn| {
                let mode: String = conn.query_row("PRAGMA journal_mode", [], |row| row.get(0))?;
                Ok((server_id(conn)?, mode, version(conn)))
            })
            .await
            .unwrap();
        assert_eq!(again, id);
        assert_eq!(mode, "wal");
        assert_eq!(schema, SCHEMA_VERSION);
        assert!(
            !upgrade_copy(&path).unwrap().exists(),
            "a database made new or already up to date is not copied"
        );
    }

    #[test]
    fn an_upgrade_keeps_one_copy_of_the_database_as_it_was() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("oleafly-server.sqlite3");
        let copy = upgrade_copy(&path).unwrap();
        let older = |version: usize, title: &str| {
            let _ = std::fs::remove_file(&path);
            let mut conn = Connection::open(&path).unwrap();
            conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
            migrated_to(&mut conn, version);
            conn.execute_batch(&format!(
                "INSERT INTO accounts (id, display_name, server_role, created_at, updated_at) VALUES ('a1', '{title}', 'member', 1, 1);"
            ))
            .unwrap();
        };
        let kept = |file: &Path| {
            let conn = Connection::open(file).unwrap();
            let name: String = conn
                .query_row("SELECT display_name FROM accounts", [], |row| row.get(0))
                .unwrap();
            (version(&conn), name)
        };
        older(SCHEMA_VERSION as usize - 1, "Ada");
        drop(Db::open(&path).unwrap());
        assert_eq!(kept(&copy), (SCHEMA_VERSION - 1, "Ada".to_owned()));
        assert_eq!(kept(&path), (SCHEMA_VERSION, "Ada".to_owned()));
        drop(Db::open(&path).unwrap());
        assert_eq!(kept(&copy), (SCHEMA_VERSION - 1, "Ada".to_owned()));
        older(SCHEMA_VERSION as usize - 2, "Bo");
        drop(Db::open(&path).unwrap());
        assert_eq!(kept(&copy), (SCHEMA_VERSION - 2, "Bo".to_owned()));
        let left: Vec<String> = std::fs::read_dir(directory.path())
            .unwrap()
            .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
            .filter(|name| name.contains(BEFORE_UPGRADE))
            .collect();
        assert_eq!(left, ["oleafly-server.sqlite3.before-upgrade"]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_read_sees_one_state_when_a_write_lands_between_its_statements() {
        let directory = tempfile::tempdir().unwrap();
        let db = Db::open(&directory.path().join("oleafly-server.sqlite3")).unwrap();
        db.call(|conn| meta_set(conn, "count", "1")).await.unwrap();
        let (reached, between) = std::sync::mpsc::channel::<()>();
        let (resume, resumed) = std::sync::mpsc::channel::<()>();
        let reader = db.clone();
        let reading = tokio::spawn(async move {
            reader
                .read(move |conn| {
                    let first = meta_get(conn, "count")?;
                    reached.send(()).unwrap();
                    resumed.recv().unwrap();
                    Ok((first, meta_get(conn, "count")?))
                })
                .await
        });
        tokio::task::spawn_blocking(move || between.recv())
            .await
            .unwrap()
            .unwrap();
        db.call(|conn| meta_set(conn, "count", "2")).await.unwrap();
        resume.send(()).unwrap();
        let (first, second) = reading.await.unwrap().unwrap();
        assert_eq!(first, second);
        let after = db.read(|conn| meta_get(conn, "count")).await.unwrap();
        assert_eq!(after.as_deref(), Some("2"));
    }

    #[tokio::test]
    async fn a_grouped_write_that_fails_takes_back_only_its_own_changes() {
        let db = Db::open_in_memory().unwrap();
        db.call(|conn| {
            conn.execute_batch("CREATE TABLE notes (text TEXT NOT NULL)")?;
            Ok(())
        })
        .await
        .unwrap();
        let (held, holding) = std::sync::mpsc::channel::<()>();
        let (release, released) = std::sync::mpsc::channel::<()>();
        let busy = {
            let db = db.clone();
            tokio::spawn(async move {
                db.call(move |_| {
                    let _ = held.send(());
                    let _ = released.recv();
                    Ok(())
                })
                .await
            })
        };
        tokio::task::spawn_blocking(move || holding.recv())
            .await
            .unwrap()
            .unwrap();
        let kept = {
            let db = db.clone();
            tokio::spawn(async move {
                db.write_grouped(|conn| {
                    conn.execute("INSERT INTO notes VALUES ('kept')", [])?;
                    Ok(Written::now(()))
                })
                .await
            })
        };
        let refused = {
            let db = db.clone();
            tokio::spawn(async move {
                db.write_grouped(|conn| {
                    conn.execute("INSERT INTO notes VALUES ('taken back')", [])?;
                    Err::<Written<()>, _>(ServerError::Conflict("refused".to_string()))
                })
                .await
            })
        };
        for _ in 0..1_000 {
            if db.waiting_writes() == 2 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        assert_eq!(db.waiting_writes(), 2);
        let commits = db.grouped_commits();
        release.send(()).unwrap();
        busy.await.unwrap().unwrap();
        assert!(kept.await.unwrap().is_ok());
        assert!(matches!(
            refused.await.unwrap(),
            Err(ServerError::Conflict(_))
        ));
        assert_eq!(db.grouped_commits(), commits + 1);
        let notes: Vec<String> = db
            .call(|conn| {
                let mut statement = conn.prepare("SELECT text FROM notes")?;
                let notes = statement
                    .query_map([], |row| row.get(0))?
                    .collect::<Result<Vec<String>, _>>()?;
                Ok(notes)
            })
            .await
            .unwrap();
        assert_eq!(notes, ["kept"]);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn reads_run_beside_a_slow_write_and_see_what_it_committed() {
        let directory = tempfile::tempdir().unwrap();
        let db = Db::open(&directory.path().join("oleafly-server.sqlite3")).unwrap();
        db.call(|conn| meta_set(conn, "first", "1")).await.unwrap();
        let writer = db.clone();
        let (started, writing) = tokio::sync::oneshot::channel();
        let slow = tokio::spawn(async move {
            writer
                .call(move |conn| {
                    let transaction = conn.transaction()?;
                    meta_set(&transaction, "second", "2")?;
                    let _ = started.send(());
                    std::thread::sleep(Duration::from_millis(600));
                    transaction.commit()?;
                    Ok(())
                })
                .await
        });
        writing.await.unwrap();
        let begun = std::time::Instant::now();
        let read = db
            .read(|conn| Ok((meta_get(conn, "first")?, meta_get(conn, "second")?)))
            .await
            .unwrap();
        assert!(
            begun.elapsed() < Duration::from_millis(300),
            "a read waited {:?} for the write",
            begun.elapsed()
        );
        assert_eq!(read, (Some("1".to_owned()), None));
        slow.await.unwrap().unwrap();
        let after = db.read(|conn| meta_get(conn, "second")).await.unwrap();
        assert_eq!(after.as_deref(), Some("2"));
        let refused = db
            .read(|conn| Ok(meta_set(conn, "third", "3").is_err()))
            .await
            .unwrap();
        assert!(refused, "a read connection must not write");
    }

    #[tokio::test]
    async fn a_database_from_a_newer_server_is_refused() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("oleafly-server.sqlite3");
        let db = Db::open(&path).unwrap();
        db.call(|conn| {
            conn.execute_batch("PRAGMA user_version = 99;")?;
            Ok(())
        })
        .await
        .unwrap();
        drop(db);
        match Db::open(&path) {
            Err(ServerError::Internal(message)) => assert!(message.contains("newer"), "{message}"),
            Err(other) => panic!("unexpected error {other}"),
            Ok(_) => panic!("a newer schema must be refused"),
        }
    }

    #[tokio::test]
    async fn foreign_keys_checks_and_unique_constraints_hold() {
        let db = Db::open_in_memory().unwrap();
        db.call(|conn| {
            let orphan = conn.execute(
                "INSERT INTO devices (id, account_id, public_key, name, platform, created_at) VALUES ('d0', 'missing', 'k0', 'Laptop', 'macos', 1)",
                [],
            );
            assert!(!is_unique_violation(orphan.as_ref().unwrap_err()));
            conn.execute(
                "INSERT INTO accounts (id, display_name, server_role, created_at, updated_at) VALUES ('a1', 'Ada', 'member', 1, 1)",
                [],
            )?;
            conn.execute(
                "INSERT INTO devices (id, account_id, public_key, name, platform, created_at) VALUES ('d1', 'a1', 'k1', 'Laptop', 'macos', 1)",
                [],
            )?;
            let same_key = conn
                .execute(
                    "INSERT INTO devices (id, account_id, public_key, name, platform, created_at) VALUES ('d2', 'a1', 'k1', 'Desktop', 'linux', 1)",
                    [],
                )
                .unwrap_err();
            assert!(is_unique_violation(&same_key));
            conn.execute(
                "INSERT INTO identities (issuer, subject, provider_id, account_id, login, linked_at) VALUES ('https://github.com', '42', 'github', 'a1', 'ada', 1)",
                [],
            )?;
            let same_identity = conn
                .execute(
                    "INSERT INTO identities (issuer, subject, provider_id, account_id, login, linked_at) VALUES ('https://github.com', '42', 'github', 'a1', 'ada-2', 2)",
                    [],
                )
                .unwrap_err();
            assert!(is_unique_violation(&same_identity));
            conn.execute(
                "INSERT INTO allowlist (id, kind, provider_id, value, match_key, server_role, created_at) VALUES ('l1', 'email', '', 'Ada@Uni.edu', 'ada@uni.edu', 'member', 1)",
                [],
            )?;
            let same_entry = conn
                .execute(
                    "INSERT INTO allowlist (id, kind, provider_id, value, match_key, server_role, created_at) VALUES ('l2', 'email', '', 'ada@uni.edu', 'ada@uni.edu', 'admin', 2)",
                    [],
                )
                .unwrap_err();
            assert!(is_unique_violation(&same_entry));
            let staff_rule = conn.execute(
                "INSERT INTO domain_rules (id, domain, server_role, created_at) VALUES ('r1', 'uni.edu', 'admin', 1)",
                [],
            );
            assert!(staff_rule.is_err());
            conn.execute("UPDATE accounts SET status = 'removed' WHERE id = 'a1'", [])?;
            let unknown_status = conn.execute("UPDATE accounts SET status = 'deleted' WHERE id = 'a1'", []);
            assert!(unknown_status.is_err());
            conn.execute("UPDATE devices SET revoked_at = 5 WHERE id = 'd1'", [])?;
            let revoked: Option<i64> = conn.query_row("SELECT revoked_at FROM devices WHERE id = 'd1'", [], |row| row.get(0))?;
            assert_eq!(revoked, Some(5));
            let wrong_type = conn.execute("UPDATE devices SET revoked_at = 'soon' WHERE id = 'd1'", []);
            assert!(wrong_type.is_err());
            Ok(())
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn sign_in_tables_have_the_columns_phase_one_sign_in_uses() {
        let db = Db::open_in_memory().unwrap();
        db.call(|conn| {
            conn.execute(
                "INSERT INTO accounts (id, display_name, server_role, created_at, updated_at) VALUES ('a1', 'Ada', 'member', 1, 1)",
                [],
            )?;
            conn.execute(
                "INSERT INTO devices (id, account_id, public_key, name, platform, created_at, last_seen_at, revoked_at) VALUES ('d1', 'a1', 'k1', 'Laptop', 'macos', 1, NULL, NULL)",
                [],
            )?;
            conn.execute(
                "INSERT INTO pending_auth (id, provider_id, client_state, redirect_uri, code_challenge, device_public_key, device_name, platform, setup_code_hash, provider_verifier, provider_nonce, created_at, expires_at) VALUES ('s', 'github', 'client', 'http://127.0.0.1:5000/callback', 'challenge', 'k1', 'Laptop', 'macos', NULL, 'verifier', 'nonce', 1, 600001)",
                [],
            )?;
            conn.execute(
                "INSERT INTO auth_codes (code_hash, account_id, code_challenge, device_public_key, device_name, platform, created_at, expires_at, used_at) VALUES ('c', 'a1', 'challenge', 'k1', 'Laptop', 'macos', 1, 120001, NULL)",
                [],
            )?;
            conn.execute("INSERT INTO nonces (nonce, expires_at) VALUES ('n', 120001)", [])?;
            conn.execute(
                "INSERT INTO refresh_tokens (token_hash, family_id, account_id, device_id, created_at, expires_at) VALUES ('old', 'f1', 'a1', 'd1', 1, 5184000001)",
                [],
            )?;
            conn.execute(
                "INSERT INTO refresh_tokens (token_hash, family_id, account_id, device_id, created_at, expires_at) VALUES ('new', 'f1', 'a1', 'd1', 2, 5184000002)",
                [],
            )?;
            conn.execute(
                "UPDATE refresh_tokens SET rotated_at = 2, replaced_by = 'new', grace_reply = ?1 WHERE token_hash = 'old'",
                params![vec![1u8, 2, 3]],
            )?;
            conn.execute(
                "UPDATE refresh_tokens SET revoked_at = 3 WHERE family_id = 'f1' AND token_hash = 'new'",
                [],
            )?;
            let (family, replaced, reply): (String, String, Vec<u8>) = conn.query_row(
                "SELECT family_id, replaced_by, grace_reply FROM refresh_tokens WHERE token_hash = 'old'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )?;
            assert_eq!(family, "f1");
            assert_eq!(replaced, "new");
            assert_eq!(reply, vec![1, 2, 3]);
            let revoked: Option<i64> = conn.query_row(
                "SELECT revoked_at FROM refresh_tokens WHERE token_hash = 'new'",
                [],
                |row| row.get(0),
            )?;
            assert_eq!(revoked, Some(3));
            let (verifier, nonce): (String, String) = conn.query_row(
                "SELECT provider_verifier, provider_nonce FROM pending_auth WHERE id = 's'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?;
            assert_eq!((verifier.as_str(), nonce.as_str()), ("verifier", "nonce"));
            assert_eq!(count(conn, "auth_codes"), 1);
            assert_eq!(count(conn, "nonces"), 1);
            Ok(())
        })
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn meta_values_round_trip() {
        let db = Db::open_in_memory().unwrap();
        db.call(|conn| {
            assert_eq!(meta_get(conn, SETUP_CODE_HASH_KEY)?, None);
            meta_set(conn, SETUP_CODE_HASH_KEY, "first")?;
            meta_set(conn, SETUP_CODE_HASH_KEY, "second")?;
            assert_eq!(
                meta_get(conn, SETUP_CODE_HASH_KEY)?.as_deref(),
                Some("second")
            );
            meta_delete(conn, SETUP_CODE_HASH_KEY)?;
            assert_eq!(meta_get(conn, SETUP_CODE_HASH_KEY)?, None);
            Ok(())
        })
        .await
        .unwrap();
    }

    #[test]
    fn parse_id_rejects_non_canonical_ids() {
        let id = ServerId::new_v7();
        assert_eq!(parse_id::<ServerId>(&id.to_string()).unwrap(), id);
        assert!(matches!(
            parse_id::<ServerId>(&id.to_string().to_uppercase()),
            Err(ServerError::Internal(_))
        ));
    }
}
