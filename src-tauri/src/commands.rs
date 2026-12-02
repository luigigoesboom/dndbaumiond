//! Tauri commands = the old Express routes. Storage only: character normalization,
//! custom-content validation and SRD reshaping stay in TypeScript (src/api.ts, src/srd.ts).
//!
//! Errors serialize as `{ status, error }` with HTTP-style codes (400 / 404 / 422).

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};

use rusqlite::{params, Connection, OptionalExtension, Params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use crate::srd::srd_text;

pub struct Db(pub Mutex<Connection>);

impl Db {
    pub fn conn(&self) -> MutexGuard<'_, Connection> {
        // A panic mid-query can't leave SQLite inconsistent, so a poisoned lock is still usable.
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[derive(Debug, Serialize)]
pub struct ApiError {
    status: u16,
    error: String,
}

impl ApiError {
    fn new(status: u16, error: impl Into<String>) -> Self {
        Self { status, error: error.into() }
    }
}

impl From<rusqlite::Error> for ApiError {
    fn from(e: rusqlite::Error) -> Self {
        eprintln!("[db] {e}");
        Self::new(500, "Database error")
    }
}

impl From<serde_json::Error> for ApiError {
    fn from(e: serde_json::Error) -> Self {
        eprintln!("[json] {e}");
        Self::new(500, "Stored data could not be read")
    }
}

pub type ApiResult<T> = Result<T, ApiError>;

/// Runs a query whose single column is a JSON string (built with json_object) and parses each row.
fn query_json(conn: &Connection, sql: &str, p: impl Params) -> ApiResult<Vec<Value>> {
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map(p, |r| r.get::<_, String>(0))?;
    rows.map(|s| Ok(serde_json::from_str(&s?)?)).collect()
}

fn query_one(conn: &Connection, sql: &str, p: impl Params) -> ApiResult<Option<Value>> {
    let s = conn.query_row(sql, p, |r| r.get::<_, String>(0)).optional()?;
    Ok(s.map(|s| serde_json::from_str(&s)).transpose()?)
}

fn check_id(id: i64) -> ApiResult<()> {
    if id > 0 { Ok(()) } else { Err(ApiError::new(400, "Invalid id")) }
}

// ---------------------------------------------------------------- characters

const CHARACTER_JSON: &str = "json_object('id', id, 'data', json(data), 'version', version, \
     'createdAt', created_at, 'updatedAt', updated_at)";

pub fn list_characters(conn: &Connection) -> ApiResult<Vec<Value>> {
    query_json(
        conn,
        "SELECT json_object('id', id, 'name', name, 'race', race, 'className', class_name, \
           'level', level, 'updatedAt', updated_at)
         FROM characters ORDER BY updated_at DESC",
        [],
    )
}

pub fn get_character(conn: &Connection, id: i64) -> ApiResult<Value> {
    check_id(id)?;
    query_one(conn, &format!("SELECT {CHARACTER_JSON} FROM characters WHERE id = ?1"), [id])?
        .ok_or_else(|| ApiError::new(404, "Character not found"))
}

pub fn create_character(conn: &Connection, data: &Value) -> ApiResult<Value> {
    if !data.is_object() {
        return Err(ApiError::new(400, "Body must be a character object"));
    }
    let sql = format!("INSERT INTO characters (data) VALUES (?1) RETURNING {CHARACTER_JSON}");
    query_one(conn, &sql, [data.to_string()])?.ok_or_else(|| ApiError::new(500, "Insert returned nothing"))
}

/// Single user, so a save simply replaces the stored document.
pub fn update_character(conn: &Connection, id: i64, data: &Value) -> ApiResult<Value> {
    check_id(id)?;
    if !data.get("name").is_some_and(Value::is_string) {
        return Err(ApiError::new(400, "Body must be a character object with a name"));
    }
    let sql = format!(
        "UPDATE characters SET data = ?1, version = version + 1, updated_at = datetime('now')
         WHERE id = ?2 RETURNING {CHARACTER_JSON}"
    );
    query_one(conn, &sql, params![data.to_string(), id])?.ok_or_else(|| ApiError::new(404, "Character not found"))
}

pub fn delete_character(conn: &Connection, id: i64) -> ApiResult<()> {
    check_id(id)?;
    match conn.execute("DELETE FROM characters WHERE id = ?1", [id])? {
        0 => Err(ApiError::new(404, "Character not found")),
        _ => Ok(()),
    }
}

#[tauri::command]
pub fn characters_list(db: State<Db>) -> ApiResult<Vec<Value>> {
    list_characters(&db.conn())
}

#[tauri::command]
pub fn character_get(db: State<Db>, id: i64) -> ApiResult<Value> {
    get_character(&db.conn(), id)
}

#[tauri::command]
pub fn character_create(db: State<Db>, data: Value) -> ApiResult<Value> {
    create_character(&db.conn(), &data)
}

#[tauri::command]
pub fn character_update(db: State<Db>, id: i64, data: Value) -> ApiResult<Value> {
    update_character(&db.conn(), id, &data)
}

#[tauri::command]
pub fn character_delete(db: State<Db>, id: i64) -> ApiResult<()> {
    delete_character(&db.conn(), id)
}

// ---------------------------------------------------------------- JSON libraries

/// User-entered JSON documents with a `name`. Deserialized from a fixed set of
/// strings, so the table name interpolated into SQL is always a trusted constant.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Library {
    CustomClasses,
    CustomSubclasses,
    SpellCollections,
    ClassInfo,
}

impl Library {
    fn table(self) -> &'static str {
        match self {
            Library::CustomClasses => "custom_classes",
            Library::CustomSubclasses => "custom_subclasses",
            Library::SpellCollections => "spell_collections",
            Library::ClassInfo => "class_info",
        }
    }
    fn not_found(self) -> ApiError {
        let noun = match self {
            Library::CustomClasses => "class",
            Library::CustomSubclasses => "subclass",
            Library::SpellCollections => "spell collection",
            Library::ClassInfo => "class info",
        };
        ApiError::new(404, format!("{noun} not found"))
    }
}

const LIBRARY_JSON: &str = "json_object('id', id, 'name', name, 'data', json(data), 'updatedAt', updated_at)";

fn require_object(data: &Value) -> ApiResult<()> {
    if data.is_object() { Ok(()) } else { Err(ApiError::new(422, "Expected a JSON object")) }
}

pub fn library_list_in(conn: &Connection, lib: Library) -> ApiResult<Vec<Value>> {
    let sql = format!("SELECT {LIBRARY_JSON} FROM {} ORDER BY name COLLATE NOCASE", lib.table());
    query_json(conn, &sql, [])
}

#[tauri::command]
pub fn library_list(db: State<Db>, library: Library) -> ApiResult<Vec<Value>> {
    library_list_in(&db.conn(), library)
}

#[tauri::command]
pub fn library_create(db: State<Db>, library: Library, data: Value) -> ApiResult<Value> {
    require_object(&data)?;
    let sql = format!("INSERT INTO {} (data) VALUES (?1) RETURNING {LIBRARY_JSON}", library.table());
    query_one(&db.conn(), &sql, [data.to_string()])?.ok_or_else(|| ApiError::new(500, "Insert returned nothing"))
}

#[tauri::command]
pub fn library_update(db: State<Db>, library: Library, id: i64, data: Value) -> ApiResult<Value> {
    check_id(id)?;
    require_object(&data)?;
    let sql = format!(
        "UPDATE {} SET data = ?1, updated_at = datetime('now') WHERE id = ?2 RETURNING {LIBRARY_JSON}",
        library.table()
    );
    query_one(&db.conn(), &sql, params![data.to_string(), id])?.ok_or_else(|| library.not_found())
}

#[tauri::command]
pub fn library_delete(db: State<Db>, library: Library, id: i64) -> ApiResult<()> {
    check_id(id)?;
    let sql = format!("DELETE FROM {} WHERE id = ?1", library.table());
    match db.conn().execute(&sql, [id])? {
        0 => Err(library.not_found()),
        _ => Ok(()),
    }
}

// ---------------------------------------------------------------- images

/// Generous cap; the frontend already shrinks big pictures before saving.
const MAX_IMAGE_BYTES: usize = 25 * 1024 * 1024;

pub fn save_image(conn: &Connection, data_url: &str) -> ApiResult<i64> {
    if !data_url.starts_with("data:image/") {
        return Err(ApiError::new(422, "That isn't an image"));
    }
    if data_url.len() > MAX_IMAGE_BYTES {
        return Err(ApiError::new(422, "That image is too large"));
    }
    Ok(conn.query_row("INSERT INTO images (data_url) VALUES (?1) RETURNING id", [data_url], |r| r.get(0))?)
}

pub fn get_image(conn: &Connection, id: i64) -> ApiResult<String> {
    check_id(id)?;
    conn.query_row("SELECT data_url FROM images WHERE id = ?1", [id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| ApiError::new(404, "Image not found"))
}

#[tauri::command]
pub fn image_save(db: State<Db>, data_url: String) -> ApiResult<i64> {
    save_image(&db.conn(), &data_url)
}

#[tauri::command]
pub fn image_get(db: State<Db>, id: i64) -> ApiResult<String> {
    get_image(&db.conn(), id)
}

/// Deleting an image that's already gone is fine.
#[tauri::command]
pub fn image_delete(db: State<Db>, id: i64) -> ApiResult<()> {
    check_id(id)?;
    db.conn().execute("DELETE FROM images WHERE id = ?1", [id])?;
    Ok(())
}

// ---------------------------------------------------------------- exports

/// Keeps a user-supplied file name to a plain name: no folders, no characters Windows forbids.
pub fn safe_file_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { '_' } else { c })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    let base = if trimmed.is_empty() { "export" } else { trimmed };
    base.chars().take(80).collect()
}

/// Writes `text` to `<dir>/<name>.json`, adding " (2)", " (3)"… instead of overwriting.
pub fn write_unique(dir: &std::path::Path, name: &str, text: &str) -> ApiResult<std::path::PathBuf> {
    std::fs::create_dir_all(dir).map_err(|e| ApiError::new(500, format!("Couldn't open the folder: {e}")))?;
    let base = safe_file_name(name);
    for n in 1..1000 {
        let file = if n == 1 { format!("{base}.json") } else { format!("{base} ({n}).json") };
        let path = dir.join(file);
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut f) => {
                use std::io::Write;
                f.write_all(text.as_bytes()).map_err(|e| ApiError::new(500, format!("Couldn't save the file: {e}")))?;
                return Ok(path);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(ApiError::new(500, format!("Couldn't save the file: {e}"))),
        }
    }
    Err(ApiError::new(500, "Too many files with that name"))
}

/// Saves a JSON export into the user's Downloads folder and returns the full path.
#[tauri::command]
pub fn save_to_downloads(app: tauri::AppHandle, name: String, text: String) -> ApiResult<String> {
    use tauri::Manager;
    let dir = app.path().download_dir().map_err(|e| ApiError::new(500, format!("No Downloads folder: {e}")))?;
    Ok(write_unique(&dir, &name, &text)?.display().to_string())
}

/// Opens Explorer with the exported file selected.
#[tauri::command]
pub fn show_in_folder(path: String) -> ApiResult<()> {
    if !std::path::Path::new(&path).is_file() {
        return Err(ApiError::new(404, "That file isn't there any more"));
    }
    std::process::Command::new("explorer")
        .arg(format!("/select,{path}"))
        .spawn()
        .map_err(|e| ApiError::new(500, format!("Couldn't open Explorer: {e}")))?;
    Ok(())
}

// ---------------------------------------------------------------- SRD data

/// Raw SRD files by name, as JSON text (the frontend parses and reshapes them).
#[tauri::command]
pub fn srd_files(ruleset: String, names: Vec<String>) -> ApiResult<HashMap<String, &'static str>> {
    names
        .into_iter()
        .map(|name| match srd_text(&ruleset, &name) {
            Some(text) => Ok((name, text)),
            None => Err(ApiError::new(404, format!("Unknown SRD file {ruleset}/{name}"))),
        })
        .collect()
}

// ---------------------------------------------------------------- window

/// Installs an update the page downloaded and checked (src/Updater.tsx). The new exe arrives as the
/// raw request body. Windows can't overwrite a running program but can rename it, so: write the new
/// one next to this exe, rename this exe to "<name>.old", put the new one in its place, start it and
/// quit (main.rs tidies the .old away on the next start). Files the app writes itself carry no
/// "downloaded from the internet" mark, so Windows SmartScreen doesn't ask again.
#[tauri::command]
pub fn install_update(app: tauri::AppHandle, request: tauri::ipc::Request<'_>, db: State<Db>) -> ApiResult<()> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(ApiError::new(400, "The update didn't arrive as a file"));
    };
    if bytes.len() < 1_000_000 || !bytes.starts_with(b"MZ") {
        return Err(ApiError::new(422, "That download isn't a Windows program"));
    }
    let exe = std::env::current_exe().map_err(|e| ApiError::new(500, format!("Can't find the app's own file: {e}")))?;
    replace_exe(&exe, bytes).map_err(|e| ApiError::new(500, e))?;
    checkpoint(&db.conn());
    if let Err(e) = std::process::Command::new(&exe).spawn() {
        undo_replace(&exe);
        return Err(ApiError::new(500, format!("Can't start the new version: {e}")));
    }
    app.exit(0);
    Ok(())
}

/// Puts `bytes` in place of the program at `exe`, keeping the previous one as "<name>.old".
/// On any failure, everything is left as it was.
pub fn replace_exe(exe: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    let new = exe.with_extension("new");
    let old = exe.with_extension("old");
    let _ = std::fs::remove_file(&old);
    std::fs::write(&new, bytes).map_err(|e| format!("Can't save the update next to the app (is it in a folder you can write to?): {e}"))?;
    if let Err(e) = std::fs::rename(exe, &old) {
        let _ = std::fs::remove_file(&new);
        return Err(format!("Can't swap the app's file: {e}"));
    }
    if let Err(e) = std::fs::rename(&new, exe) {
        let _ = std::fs::rename(&old, exe);
        return Err(format!("Can't put the update in place: {e}"));
    }
    Ok(())
}

/// Goes back to the previous version after replace_exe (if the new one won't start).
fn undo_replace(exe: &std::path::Path) {
    let _ = std::fs::rename(exe, exe.with_extension("new"));
    let _ = std::fs::rename(exe.with_extension("old"), exe);
}

/// Called by the page once pending saves are flushed (see main.rs close handshake).
#[tauri::command]
pub fn close_window(window: tauri::Window, db: State<Db>) {
    checkpoint(&db.conn());
    let _ = window.destroy();
}

/// Folds the write-ahead log back into dnd.sqlite, so the file on disk is complete by itself
/// (copying just dnd.sqlite then gives a full backup). Harmless if there's nothing to fold in.
pub fn checkpoint(conn: &Connection) {
    if let Err(e) = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);") {
        eprintln!("[db] checkpoint failed: {e}");
    }
}

#[cfg(test)]
mod tests {

    #[test]
    fn an_update_replaces_the_program_and_keeps_the_old_one() {
        let dir = std::env::temp_dir().join(format!("dnd-update-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("DnD-Baumiond.exe");
        std::fs::write(&exe, b"MZ old").unwrap();
        std::fs::write(dir.join("DnD-Baumiond.old"), b"older").unwrap(); // left from an earlier update
        super::replace_exe(&exe, b"MZ new").unwrap();
        assert_eq!(std::fs::read(&exe).unwrap(), b"MZ new");
        assert_eq!(std::fs::read(dir.join("DnD-Baumiond.old")).unwrap(), b"MZ old");
        assert!(!dir.join("DnD-Baumiond.new").exists());
        super::undo_replace(&exe);
        assert_eq!(std::fs::read(&exe).unwrap(), b"MZ old");
        // A program that isn't there: an error, and nothing left behind.
        assert!(super::replace_exe(&dir.join("missing.exe"), b"MZ").is_err());
        assert!(!dir.join("missing.new").exists());
        std::fs::remove_dir_all(&dir).ok();
    }

    use super::*;
    use serde_json::json;
    use std::path::Path;

    fn conn() -> Connection {
        crate::db::open(Path::new(":memory:")).unwrap()
    }

    #[test]
    fn character_round_trip() {
        let c = conn();
        let created = create_character(&c, &json!({ "name": "Elara", "level": 5 })).unwrap();
        let id = created["id"].as_i64().unwrap();
        assert_eq!(created["data"]["name"], "Elara");

        let list = list_characters(&c).unwrap();
        assert_eq!(list[0]["name"], "Elara");
        assert_eq!(list[0]["level"], 5);

        let saved = update_character(&c, id, &json!({ "name": "Elara Vey" })).unwrap();
        assert_eq!(saved["data"]["name"], "Elara Vey");
        assert_eq!(get_character(&c, id).unwrap()["data"]["name"], "Elara Vey");

        delete_character(&c, id).unwrap();
        assert_eq!(get_character(&c, id).unwrap_err().status, 404);
        assert_eq!(delete_character(&c, id).unwrap_err().status, 404);
    }

    #[test]
    fn images_round_trip() {
        let c = conn();
        let url = "data:image/png;base64,iVBORw0KGgo=";
        let id = save_image(&c, url).unwrap();
        assert_eq!(get_image(&c, id).unwrap(), url);
        assert_eq!(save_image(&c, "javascript:alert(1)").unwrap_err().status, 422);
        assert_eq!(get_image(&c, 999).unwrap_err().status, 404);
    }

    #[test]
    fn rejects_bad_input() {
        let c = conn();
        assert_eq!(create_character(&c, &json!([1])).unwrap_err().status, 400);
        assert_eq!(update_character(&c, 1, &json!({ "level": 1 })).unwrap_err().status, 400);
        assert_eq!(get_character(&c, 0).unwrap_err().status, 400);
        assert_eq!(update_character(&c, 99, &json!({ "name": "x" })).unwrap_err().status, 404);
    }

    #[test]
    fn library_names_come_from_the_document() {
        let c = conn();
        c.execute("INSERT INTO custom_classes (data) VALUES (?1)", [json!({ "name": "Tamer" }).to_string()]).unwrap();
        let list = library_list_in(&c, Library::CustomClasses).unwrap();
        assert_eq!(list[0]["name"], "Tamer");
        assert_eq!(list[0]["data"]["name"], "Tamer");
    }

    #[test]
    fn exports_never_overwrite_or_escape_the_folder() {
        assert_eq!(safe_file_name(r"..\..\evil/na:me"), "_.._evil_na_me");
        assert_eq!(safe_file_name("  "), "export");
        let dir = std::env::temp_dir().join(format!("dnd-export-test-{}", std::process::id()));
        let a = write_unique(&dir, "Euric", "{}").unwrap();
        let b = write_unique(&dir, "Euric", "{}").unwrap();
        assert!(a.ends_with("Euric.json") && b.ends_with("Euric (2).json"));
        assert!(b.starts_with(&dir));
    }

    #[test]
    fn every_srd_file_is_embedded() {
        for (ruleset, lineage, sub) in [("2014", "Races", "Subraces"), ("2024", "Species", "Subspecies")] {
            for name in ["Backgrounds", "Classes", "Conditions", "Languages", "Levels", "Spells", lineage, sub] {
                let text = srd_text(ruleset, name).unwrap_or_else(|| panic!("missing {ruleset}/{name}"));
                assert!(serde_json::from_str::<Value>(text).unwrap().is_array());
            }
        }
        assert!(srd_files("2014".into(), vec!["../secrets".into()]).is_err());
    }
}
