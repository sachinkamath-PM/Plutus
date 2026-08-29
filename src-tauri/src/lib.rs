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

const KEYRING_SERVICE: &str = "in.co.buildquick.plutus";
const KEYRING_ACCOUNT: &str = "local-vault-master-key";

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
        );",
        )
        .map_err(|error| error.to_string())?;
    connection
        .pragma_update(None, "user_version", 1)
        .map_err(|error| error.to_string())?;
    connection
        .execute(
            "INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES(1, ?1)",
            params![now_epoch()?],
        )
        .map_err(|error| error.to_string())?;
    Ok(connection)
}

fn keyring_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT).map_err(|error| error.to_string())
}

#[tauri::command]
fn vault_load(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let connection = open_database(&app)?;
    connection
        .query_row("SELECT payload FROM vault WHERE id = 1", [], |row| {
            row.get(0)
        })
        .optional()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn vault_save(app: tauri::AppHandle, payload: String) -> Result<(), String> {
    serde_json::from_str::<serde_json::Value>(&payload)
        .map_err(|error| format!("Refusing to store an invalid vault envelope: {error}"))?;
    let mut connection = open_database(&app)?;
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    let existing: Option<String> = transaction
        .query_row("SELECT payload FROM vault WHERE id = 1", [], |row| {
            row.get(0)
        })
        .optional()
        .map_err(|error| error.to_string())?;
    let saved_at = now_epoch()?;
    if let Some(previous) = existing {
        transaction
            .execute(
                "INSERT INTO vault_history(payload, created_at) VALUES(?1, ?2)",
                params![previous, saved_at],
            )
            .map_err(|error| error.to_string())?;
    }
    transaction.execute(
        "INSERT INTO vault(id, payload, updated_at) VALUES(1, ?1, ?2)
         ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at",
        params![payload, saved_at],
    ).map_err(|error| error.to_string())?;
    transaction
        .execute(
            "DELETE FROM vault_history WHERE id NOT IN
         (SELECT id FROM vault_history ORDER BY id DESC LIMIT 10)",
            [],
        )
        .map_err(|error| error.to_string())?;
    transaction.commit().map_err(|error| error.to_string())
}

#[tauri::command]
fn vault_restore_previous(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let mut connection = open_database(&app)?;
    let transaction = connection
        .transaction()
        .map_err(|error| error.to_string())?;
    let previous: Option<(i64, String)> = transaction
        .query_row(
            "SELECT id, payload FROM vault_history ORDER BY id DESC LIMIT 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|error| error.to_string())?;
    let Some((history_id, payload)) = previous else {
        return Ok(None);
    };
    transaction
        .execute(
            "UPDATE vault SET payload = ?1, updated_at = ?2 WHERE id = 1",
            params![payload, now_epoch()?],
        )
        .map_err(|error| error.to_string())?;
    transaction
        .execute(
            "DELETE FROM vault_history WHERE id = ?1",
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
fn vault_get_key() -> Result<Option<String>, String> {
    match keyring_entry()?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(format!(
            "The operating system credential store is unavailable: {error}"
        )),
    }
}

#[tauri::command]
fn vault_get_or_create_key() -> Result<String, String> {
    if let Some(value) = vault_get_key()? {
        return Ok(value);
    }
    let mut secret = [0_u8; 32];
    getrandom::fill(&mut secret).map_err(|error| error.to_string())?;
    let encoded = BASE64.encode(secret);
    keyring_entry()?
        .set_password(&encoded)
        .map_err(|error| error.to_string())?;
    Ok(encoded)
}

#[tauri::command]
fn vault_store_key(key: String) -> Result<(), String> {
    let decoded = BASE64.decode(&key).map_err(|error| error.to_string())?;
    if decoded.len() != 32 {
        return Err("Vault keys must contain exactly 32 bytes.".into());
    }
    keyring_entry()?
        .set_password(&key)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn vault_delete(app: tauri::AppHandle) -> Result<(), String> {
    let connection = open_database(&app)?;
    connection
        .execute_batch("DELETE FROM vault; DELETE FROM vault_history;")
        .map_err(|error| error.to_string())?;
    match keyring_entry()?.delete_credential() {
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
            vault_load,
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
        assert_eq!(version, 1);
        assert_eq!(integrity, "ok");
        assert_eq!(migration_count, 1);
    }

    #[test]
    fn malformed_vault_envelopes_are_rejected_by_the_json_boundary() {
        assert!(serde_json::from_str::<serde_json::Value>("not-json").is_err());
        assert!(serde_json::from_str::<serde_json::Value>(r#"{"version":4}"#).is_ok());
    }
}
