use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use rusqlite::{params, Connection, OptionalExtension};
use std::{
    fs,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeFile {
    name: String,
    contents: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceSummary {
    id: String,
    name: String,
    owner_name: String,
    updated_at: i64,
    last_opened_at: i64,
}

const KEYRING_SERVICE: &str = "in.co.buildquick.plutus";
const LEGACY_KEYRING_ACCOUNT: &str = "local-vault-master-key";
const LEGACY_WORKSPACE_ID: &str = "legacy";

fn now_epoch() -> Result<i64, String> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_secs() as i64)
        .map_err(|error| format!("System clock error: {error}"))
}

fn database_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    Ok(directory.join("plutus-vault.sqlite3"))
}

fn open_database(app: &tauri::AppHandle) -> Result<Connection, String> {
    open_database_at(database_path(app)?)
}

fn open_database_at(path: PathBuf) -> Result<Connection, String> {
    let connection = Connection::open(path).map_err(|error| error.to_string())?;
    connection
        .pragma_update(None, "journal_mode", "WAL")
        .map_err(|error| error.to_string())?;
    connection
        .pragma_update(None, "synchronous", "FULL")
        .map_err(|error| error.to_string())?;
    connection
        .execute_batch(
            "CREATE TABLE IF NOT EXISTS vault (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            payload TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS vault_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            payload TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            applied_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS workspaces (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            owner_name TEXT NOT NULL,
            payload TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            last_opened_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS workspace_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            workspace_id TEXT NOT NULL,
            payload TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            FOREIGN KEY(workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
        );",
        )
        .map_err(|error| error.to_string())?;
    connection
        .execute(
            "INSERT OR IGNORE INTO workspaces(id, name, owner_name, payload, updated_at, last_opened_at)
             SELECT ?1, 'Existing Plutus workspace', 'Local account', payload, updated_at, updated_at
             FROM vault WHERE id = 1",
            params![LEGACY_WORKSPACE_ID],
        )
        .map_err(|error| error.to_string())?;
    connection
        .execute(
            "INSERT INTO workspace_history(workspace_id, payload, created_at)
             SELECT ?1, history.payload, history.created_at FROM vault_history history
             WHERE EXISTS(SELECT 1 FROM workspaces WHERE id = ?1)
             AND NOT EXISTS(SELECT 1 FROM workspace_history WHERE workspace_id = ?1)",
            params![LEGACY_WORKSPACE_ID],
        )
        .map_err(|error| error.to_string())?;
    connection
        .pragma_update(None, "user_version", 2)
        .map_err(|error| error.to_string())?;
    connection
        .execute(
            "INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES(1, ?1)",
            params![now_epoch()?],
        )
        .map_err(|error| error.to_string())?;
    connection
        .execute(
            "INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES(2, ?1)",
            params![now_epoch()?],
        )
        .map_err(|error| error.to_string())?;
    Ok(connection)
}

fn validate_workspace_id(workspace_id: &str) -> Result<(), String> {
    if workspace_id.is_empty()
        || workspace_id.len() > 64
        || !workspace_id
            .bytes()
            .all(|value| value.is_ascii_alphanumeric() || value == b'-' || value == b'_')
    {
        return Err("Workspace identifiers may contain only letters, numbers, hyphens and underscores.".into());
    }
    Ok(())
}

fn validate_workspace_label(value: &str, field: &str) -> Result<(), String> {
    let length = value.trim().chars().count();
    if length == 0 || length > 120 {
        return Err(format!("{field} must contain between 1 and 120 characters."));
    }
    Ok(())
}

fn keyring_entry(workspace_id: &str) -> Result<keyring::Entry, String> {
    validate_workspace_id(workspace_id)?;
    keyring::Entry::new(
        KEYRING_SERVICE,
        &format!("local-vault-master-key:{workspace_id}"),
    )
    .map_err(|error| error.to_string())
}

fn legacy_keyring_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, LEGACY_KEYRING_ACCOUNT)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn vault_list(app: tauri::AppHandle) -> Result<Vec<WorkspaceSummary>, String> {
    let connection = open_database(&app)?;
    let mut statement = connection
        .prepare(
            "SELECT id, name, owner_name, updated_at, last_opened_at
             FROM workspaces ORDER BY last_opened_at DESC, updated_at DESC",
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map([], |row| {
            Ok(WorkspaceSummary {
                id: row.get(0)?,
                name: row.get(1)?,
                owner_name: row.get(2)?,
                updated_at: row.get(3)?,
                last_opened_at: row.get(4)?,
            })
        })
        .map_err(|error| error.to_string())?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn vault_load(app: tauri::AppHandle, workspace_id: String) -> Result<Option<String>, String> {
    validate_workspace_id(&workspace_id)?;
    let connection = open_database(&app)?;
    let payload = connection
        .query_row(
            "SELECT payload FROM workspaces WHERE id = ?1",
            params![workspace_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    if payload.is_some() {
        connection
            .execute(
                "UPDATE workspaces SET last_opened_at = ?1 WHERE id = ?2",
                params![now_epoch()?, workspace_id],
            )
            .map_err(|error| error.to_string())?;
    }
    Ok(payload)
}

fn validate_payload(payload: &str) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(payload)
        .map(|_| ())
        .map_err(|error| format!("Refusing to store an invalid vault envelope: {error}"))
}

#[tauri::command]
fn vault_create(
    app: tauri::AppHandle,
    workspace_id: String,
    name: String,
    owner_name: String,
    payload: String,
) -> Result<(), String> {
    validate_workspace_id(&workspace_id)?;
    validate_workspace_label(&name, "Workspace name")?;
    validate_workspace_label(&owner_name, "Account name")?;
    validate_payload(&payload)?;
    let saved_at = now_epoch()?;
    open_database(&app)?
        .execute(
            "INSERT INTO workspaces(id, name, owner_name, payload, updated_at, last_opened_at)
             VALUES(?1, ?2, ?3, ?4, ?5, ?5)",
            params![workspace_id, name.trim(), owner_name.trim(), payload, saved_at],
        )
        .map_err(|error| {
            if matches!(error, rusqlite::Error::SqliteFailure(ref value, _) if value.code == rusqlite::ErrorCode::ConstraintViolation) {
                "A workspace with this identifier already exists.".to_string()
            } else {
                error.to_string()
            }
        })?;
    Ok(())
}

#[tauri::command]
fn vault_save(app: tauri::AppHandle, workspace_id: String, payload: String) -> Result<(), String> {
    validate_workspace_id(&workspace_id)?;
    validate_payload(&payload)?;
    let mut connection = open_database(&app)?;
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    let existing: Option<String> = transaction
        .query_row(
            "SELECT payload FROM workspaces WHERE id = ?1",
            params![workspace_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let Some(previous) = existing else {
        return Err("This local workspace no longer exists.".into());
    };
    let saved_at = now_epoch()?;
    transaction
        .execute(
            "INSERT INTO workspace_history(workspace_id, payload, created_at) VALUES(?1, ?2, ?3)",
            params![workspace_id, previous, saved_at],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "UPDATE workspaces SET payload = ?1, updated_at = ?2, last_opened_at = ?2 WHERE id = ?3",
            params![payload, saved_at, workspace_id],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "DELETE FROM workspace_history WHERE workspace_id = ?1 AND id NOT IN
             (SELECT id FROM workspace_history WHERE workspace_id = ?1 ORDER BY id DESC LIMIT 10)",
            params![workspace_id],
        )
        .map_err(|error| error.to_string())?;
    transaction.commit().map_err(|error| error.to_string())
}

#[tauri::command]
fn vault_restore_previous(
    app: tauri::AppHandle,
    workspace_id: String,
) -> Result<Option<String>, String> {
    validate_workspace_id(&workspace_id)?;
    let mut connection = open_database(&app)?;
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    let previous: Option<(i64, String)> = transaction
        .query_row(
            "SELECT id, payload FROM workspace_history WHERE workspace_id = ?1 ORDER BY id DESC LIMIT 1",
            params![workspace_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let Some((history_id, payload)) = previous else {
        return Ok(None);
    };
    transaction
        .execute(
            "UPDATE workspaces SET payload = ?1, updated_at = ?2 WHERE id = ?3",
            params![payload, now_epoch()?, workspace_id],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "DELETE FROM workspace_history WHERE id = ?1",
            params![history_id],
        )
        .map_err(|error| error.to_string())?;
    transaction.commit().map_err(|error| error.to_string())?;
    Ok(Some(payload))
}

#[tauri::command]
fn vault_integrity(app: tauri::AppHandle) -> Result<String, String> {
    let connection = open_database(&app)?;
    connection
        .query_row("PRAGMA integrity_check", [], |row| row.get(0))
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn vault_get_key(workspace_id: String) -> Result<Option<String>, String> {
    let entry = keyring_entry(&workspace_id)?;
    match entry.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) if workspace_id == LEGACY_WORKSPACE_ID => {
            match legacy_keyring_entry()?.get_password() {
                Ok(value) => {
                    entry.set_password(&value).map_err(|error| error.to_string())?;
                    Ok(Some(value))
                }
                Err(keyring::Error::NoEntry) => Ok(None),
                Err(error) => Err(format!("The operating system credential store is unavailable: {error}")),
            }
        }
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(format!(
            "The operating system credential store is unavailable: {error}"
        )),
    }
}

#[tauri::command]
fn vault_get_or_create_key(workspace_id: String) -> Result<String, String> {
    if let Some(value) = vault_get_key(workspace_id.clone())? {
        return Ok(value);
    }
    let mut secret = [0_u8; 32];
    getrandom::fill(&mut secret).map_err(|error| error.to_string())?;
    let encoded = BASE64.encode(secret);
    keyring_entry(&workspace_id)?
        .set_password(&encoded)
        .map_err(|error| error.to_string())?;
    Ok(encoded)
}

#[tauri::command]
fn vault_store_key(workspace_id: String, key: String) -> Result<(), String> {
    let decoded = BASE64.decode(&key).map_err(|error| error.to_string())?;
    if decoded.len() != 32 {
        return Err("Vault keys must contain exactly 32 bytes.".into());
    }
    keyring_entry(&workspace_id)?
        .set_password(&key)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn vault_delete(app: tauri::AppHandle, workspace_id: String) -> Result<(), String> {
    validate_workspace_id(&workspace_id)?;
    let connection = open_database(&app)?;
    connection
        .execute(
            "DELETE FROM workspace_history WHERE workspace_id = ?1",
            params![workspace_id],
        )
        .map_err(|error| error.to_string())?;
    connection
        .execute("DELETE FROM workspaces WHERE id = ?1", params![workspace_id])
        .map_err(|error| error.to_string())?;
    match keyring_entry(&workspace_id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
async fn save_backup_file(file_name: String, contents: String) -> Result<bool, String> {
    let selected = rfd::AsyncFileDialog::new()
        .set_title("Save encrypted Plutus backup")
        .set_file_name(file_name)
        .add_filter("Plutus encrypted backup", &["plutusvault"])
        .save_file()
        .await;
    let Some(file) = selected else {
        return Ok(false);
    };
    file.write(contents.as_bytes())
        .await
        .map_err(|error| error.to_string())?;
    Ok(true)
}

#[tauri::command]
async fn open_backup_file() -> Result<Option<NativeFile>, String> {
    let selected = rfd::AsyncFileDialog::new()
        .set_title("Restore encrypted Plutus backup")
        .add_filter("Plutus encrypted backup", &["plutusvault"])
        .pick_file()
        .await;
    let Some(file) = selected else {
        return Ok(None);
    };
    let contents = String::from_utf8(file.read().await)
        .map_err(|_| "The selected backup is not a valid text file.".to_string())?;
    Ok(Some(NativeFile {
        name: file.file_name(),
        contents,
    }))
}

fn csv_cell(value: &str) -> String {
    if value.contains(',') || value.contains('"') || value.contains('\n') || value.contains('\r') {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_string()
    }
}

#[tauri::command]
async fn open_portfolio_file() -> Result<Option<NativeFile>, String> {
    use calamine::{open_workbook_auto, Reader};
    let selected = rfd::AsyncFileDialog::new()
        .set_title("Import Plutus portfolio")
        .add_filter("Portfolio files", &["csv", "xlsx", "xls", "xlsb", "ods"])
        .pick_file()
        .await;
    let Some(file) = selected else {
        return Ok(None);
    };
    let name = file.file_name();
    if name.to_lowercase().ends_with(".csv") {
        let contents = String::from_utf8(file.read().await)
            .map_err(|_| "The selected CSV is not UTF-8 encoded.".to_string())?;
        return Ok(Some(NativeFile { name, contents }));
    }
    let mut workbook = open_workbook_auto(file.path()).map_err(|error| error.to_string())?;
    let sheet_name = workbook
        .sheet_names()
        .first()
        .cloned()
        .ok_or_else(|| "The workbook does not contain a worksheet.".to_string())?;
    let range = workbook
        .worksheet_range(&sheet_name)
        .map_err(|error| error.to_string())?;
    let contents = range
        .rows()
        .map(|row| {
            row.iter()
                .map(|cell| csv_cell(&cell.to_string()))
                .collect::<Vec<_>>()
                .join(",")
        })
        .collect::<Vec<_>>()
        .join("\n");
    Ok(Some(NativeFile { name, contents }))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            vault_list,
            vault_load,
            vault_create,
            vault_save,
            vault_restore_previous,
            vault_integrity,
            vault_get_key,
            vault_get_or_create_key,
            vault_store_key,
            vault_delete,
            save_backup_file,
            open_backup_file,
            open_portfolio_file
        ])
        .run(tauri::generate_context!())
        .expect("Plutus desktop could not start");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn database_migration_creates_a_healthy_versioned_vault() {
        let directory = tempfile::tempdir().expect("temporary directory");
        let connection =
            open_database_at(directory.path().join("vault.sqlite3")).expect("database should open");
        let version: i64 = connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .expect("schema version");
        let integrity: String = connection
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .expect("integrity result");
        let migration_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM schema_migrations", [], |row| {
                row.get(0)
            })
            .expect("migration count");
        assert_eq!(version, 2);
        assert_eq!(integrity, "ok");
        assert_eq!(migration_count, 2);
    }

    #[test]
    fn legacy_vault_is_migrated_into_the_local_workspace_directory() {
        let directory = tempfile::tempdir().expect("temporary directory");
        let path = directory.path().join("vault.sqlite3");
        let connection = Connection::open(&path).expect("legacy database should open");
        connection
            .execute_batch(
                "CREATE TABLE vault (id INTEGER PRIMARY KEY, payload TEXT NOT NULL, updated_at INTEGER NOT NULL);
                 CREATE TABLE vault_history (id INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT NOT NULL, created_at INTEGER NOT NULL);
                 INSERT INTO vault(id, payload, updated_at) VALUES(1, '{\"version\":4}', 10);
                 INSERT INTO vault_history(payload, created_at) VALUES('{\"version\":3}', 9);",
            )
            .expect("legacy schema");
        drop(connection);

        let migrated = open_database_at(path).expect("database should migrate");
        let workspace: (String, String) = migrated
            .query_row(
                "SELECT id, payload FROM workspaces WHERE id = ?1",
                params![LEGACY_WORKSPACE_ID],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("migrated workspace");
        let history_count: i64 = migrated
            .query_row(
                "SELECT COUNT(*) FROM workspace_history WHERE workspace_id = ?1",
                params![LEGACY_WORKSPACE_ID],
                |row| row.get(0),
            )
            .expect("migrated history");
        assert_eq!(workspace.0, LEGACY_WORKSPACE_ID);
        assert_eq!(workspace.1, r#"{"version":4}"#);
        assert_eq!(history_count, 1);
    }

    #[test]
    fn workspace_identifiers_are_strictly_scoped() {
        assert!(validate_workspace_id("family-2026_ab").is_ok());
        assert!(validate_workspace_id("").is_err());
        assert!(validate_workspace_id("../outside").is_err());
        assert!(validate_workspace_id("workspace with spaces").is_err());
    }

    #[test]
    fn malformed_vault_envelopes_are_rejected_by_the_json_boundary() {
        assert!(serde_json::from_str::<serde_json::Value>("not-json").is_err());
        assert!(serde_json::from_str::<serde_json::Value>(r#"{"version":4}"#).is_ok());
    }
}
