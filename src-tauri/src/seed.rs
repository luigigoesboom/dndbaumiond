//! Built-in content (the repo's content/ folder, baked into the exe by build.rs): custom classes,
//! spell collections and Class info pages that every install starts with.
//!
//! Rules, so your own edits are never lost:
//! - Missing and never seeded before → added.
//! - Seeded before and you haven't changed it → updated when the app ships a newer version.
//! - You edited it → left alone. You deleted it → not added back.
//! - Already there under the same name before seeding existed → adopted if identical, else left alone.

use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;

mod files {
    include!(concat!(env!("OUT_DIR"), "/content.rs"));
}
pub use files::FILES;

pub fn file(path: &str) -> Option<&'static [u8]> {
    FILES.iter().find(|(p, _)| *p == path).map(|(_, b)| *b)
}

fn record(conn: &Connection, kind: &str, name: &str, data: &str) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO builtin_seed (kind, name, data) VALUES (?1, ?2, ?3)
         ON CONFLICT (kind, name) DO UPDATE SET data = excluded.data",
        params![kind, name, data],
    )?;
    Ok(())
}

fn seeded(conn: &Connection, kind: &str, name: &str) -> rusqlite::Result<Option<String>> {
    conn.query_row("SELECT data FROM builtin_seed WHERE kind = ?1 AND name = ?2", params![kind, name], |r| r.get(0))
        .optional()
}

fn same(a: &str, b: &str) -> bool {
    match (serde_json::from_str::<Value>(a), serde_json::from_str::<Value>(b)) {
        (Ok(x), Ok(y)) => x == y,
        _ => false,
    }
}

/// What seeding did, for the log and tests.
#[derive(Debug, Default, PartialEq)]
pub struct Report {
    pub added: Vec<String>,
    pub updated: Vec<String>,
    pub adopted: Vec<String>,
}

/// JSON documents (custom_classes, spell_collections), keyed by their "name".
fn seed_docs(conn: &Connection, table: &str, prefix: &str, report: &mut Report) -> rusqlite::Result<()> {
    for (path, bytes) in FILES.iter().filter(|(p, _)| p.starts_with(prefix) && p.ends_with(".json")) {
        let Ok(text) = std::str::from_utf8(bytes) else { continue };
        let Ok(value) = serde_json::from_str::<Value>(text) else { continue };
        let Some(name) = value.get("name").and_then(Value::as_str) else { continue };
        let data = value.to_string();
        let row: Option<(i64, String)> = conn
            .query_row(&format!("SELECT id, data FROM {table} WHERE name = ?1"), [name], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?;
        let before = seeded(conn, table, name)?;
        match (row, before) {
            (None, None) => {
                conn.execute(&format!("INSERT INTO {table} (data) VALUES (?1)"), [&data])?;
                record(conn, table, name, &data)?;
                report.added.push(path.to_string());
            }
            (None, Some(_)) => {} // you deleted it
            (Some((id, current)), Some(old)) => {
                if !same(&old, &data) && same(&current, &old) {
                    conn.execute(&format!("UPDATE {table} SET data = ?1, updated_at = datetime('now') WHERE id = ?2"), params![data, id])?;
                    record(conn, table, name, &data)?;
                    report.updated.push(path.to_string());
                }
            }
            (Some((_, current)), None) => {
                if same(&current, &data) {
                    record(conn, table, name, &data)?;
                    report.adopted.push(path.to_string());
                }
            }
        }
    }
    Ok(())
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn base64(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (chunk[0] as u32) << 16 | (*chunk.get(1).unwrap_or(&0) as u32) << 8 | *chunk.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(B64[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

fn mime(path: &str) -> Option<&'static str> {
    match path.rsplit('.').next()?.to_ascii_lowercase().as_str() {
        "webp" => Some("image/webp"),
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        _ => None,
    }
}

/// Class info: content/class-info/<folder>/info.json lists the page images in order.
fn seed_class_info(conn: &Connection, report: &mut Report) -> rusqlite::Result<()> {
    for (path, bytes) in FILES.iter().filter(|(p, _)| p.starts_with("class-info/") && p.ends_with("/info.json")) {
        let folder = &path[..path.len() - "info.json".len()];
        let Ok(info) = serde_json::from_slice::<Value>(bytes) else { continue };
        let Some(name) = info.get("name").and_then(Value::as_str) else { continue };
        let pages: Vec<&str> = info.get("pages").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();

        let row: Option<(i64, String)> =
            conn.query_row("SELECT id, data FROM class_info WHERE name = ?1", [name], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
        let before = seeded(conn, "class_info", name)?.and_then(|s| serde_json::from_str::<Value>(&s).ok());
        // Seed record: { "source": info.json as seeded, "doc": the class_info data we wrote }.
        let (replace, old_images): (Option<i64>, Vec<i64>) = match (&row, &before) {
            (None, None) => (None, vec![]),
            (None, Some(_)) => continue, // you deleted it
            (Some((id, current)), Some(b)) => {
                let unchanged_by_you = b.get("doc").map(|d| same(current, &d.to_string())).unwrap_or(false);
                let newer = b.get("source") != Some(&info);
                if !(unchanged_by_you && newer) {
                    continue;
                }
                let old = serde_json::from_str::<Value>(current)
                    .ok()
                    .and_then(|d| d.get("pages").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_i64).collect()))
                    .unwrap_or_default();
                (Some(*id), old)
            }
            (Some(_), None) => continue, // yours from before built-in content existed
        };

        let mut ids = Vec::new();
        for page in &pages {
            let file_path = format!("{folder}{page}");
            let (Some(data), Some(m)) = (file(&file_path), mime(page)) else { continue };
            let url = format!("data:{m};base64,{}", base64(data));
            ids.push(conn.query_row("INSERT INTO images (data_url) VALUES (?1) RETURNING id", [url], |r| r.get::<_, i64>(0))?);
        }
        let doc = serde_json::json!({ "name": name, "pages": ids }).to_string();
        match replace {
            None => {
                conn.execute("INSERT INTO class_info (data) VALUES (?1)", [&doc])?;
                report.added.push(path.to_string());
            }
            Some(id) => {
                conn.execute("UPDATE class_info SET data = ?1, updated_at = datetime('now') WHERE id = ?2", params![doc, id])?;
                for old in old_images {
                    conn.execute("DELETE FROM images WHERE id = ?1", [old])?;
                }
                report.updated.push(path.to_string());
            }
        }
        let record_data = serde_json::json!({ "source": info, "doc": serde_json::from_str::<Value>(&doc).unwrap() }).to_string();
        record(conn, "class_info", name, &record_data)?;
    }
    Ok(())
}

/// Adds / updates built-in content in one transaction.
pub fn seed(conn: &mut Connection) -> rusqlite::Result<Report> {
    let tx = conn.transaction()?;
    let mut report = Report::default();
    seed_docs(&tx, "custom_classes", "classes/", &mut report)?;
    seed_docs(&tx, "spell_collections", "spells/", &mut report)?;
    seed_class_info(&tx, &mut report)?;
    tx.commit()?;
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fresh() -> Connection {
        crate::db::open(std::path::Path::new(":memory:")).unwrap()
    }
    fn count(c: &Connection, table: &str) -> i64 {
        c.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn base64_matches_the_standard() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn a_new_install_gets_everything_once() {
        let classes = FILES.iter().filter(|(p, _)| p.starts_with("classes/")).count() as i64;
        let spells = FILES.iter().filter(|(p, _)| p.starts_with("spells/")).count() as i64;
        let infos = FILES.iter().filter(|(p, _)| p.ends_with("/info.json")).count() as i64;
        assert!(classes > 0 && spells > 0 && infos > 0, "content/ is empty");
        let mut c = fresh();
        let first = seed(&mut c).unwrap();
        assert_eq!(first.added.len() as i64, classes + spells + infos);
        assert_eq!(count(&c, "custom_classes"), classes);
        assert_eq!(count(&c, "spell_collections"), spells);
        assert_eq!(count(&c, "class_info"), infos);
        let images = count(&c, "images");
        assert!(images > 0);
        // Running again (every app start) changes nothing.
        assert_eq!(seed(&mut c).unwrap(), Report::default());
        assert_eq!(count(&c, "images"), images);
        // No characters are ever created.
        assert_eq!(count(&c, "characters"), 0);
    }

    #[test]
    fn your_edits_and_deletions_win() {
        let mut c = fresh();
        seed(&mut c).unwrap();
        // Edit one class, delete one spell collection.
        let (id, name): (i64, String) = c.query_row("SELECT id, name FROM custom_classes ORDER BY id LIMIT 1", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        c.execute("UPDATE custom_classes SET data = json_set(data, '$.hitDie', 12) WHERE id = ?1", [id]).unwrap();
        let spells_before = count(&c, "spell_collections");
        c.execute("DELETE FROM spell_collections WHERE id = (SELECT min(id) FROM spell_collections)", []).unwrap();
        // Pretend everything was seeded from an older content version (rows you didn't touch match it),
        // and this app version ships something newer.
        c.execute("UPDATE custom_classes SET data = json_set(data, '$.old', 1) WHERE id != ?1", [id]).unwrap();
        c.execute("UPDATE spell_collections SET data = json_set(data, '$.old', 1)", []).unwrap();
        c.execute("UPDATE builtin_seed SET data = json_set(data, '$.old', 1) WHERE kind != 'class_info'", []).unwrap();
        let report = seed(&mut c).unwrap();
        assert!(report.added.is_empty(), "deleted content must not come back: {report:?}");
        let hit_die: i64 = c.query_row("SELECT json_extract(data, '$.hitDie') FROM custom_classes WHERE id = ?1", [id], |r| r.get(0)).unwrap();
        assert_eq!(hit_die, 12, "your edit to {name} was overwritten");
        assert_eq!(count(&c, "spell_collections"), spells_before - 1);
        // Everything you didn't touch was updated to the newer version.
        let classes = FILES.iter().filter(|(p, _)| p.starts_with("classes/")).count();
        assert_eq!(report.updated.iter().filter(|p| p.starts_with("classes/")).count(), classes - 1);
        let stale: i64 = c.query_row("SELECT count(*) FROM custom_classes WHERE json_extract(data, '$.old') = 1", [], |r| r.get(0)).unwrap();
        assert_eq!(stale, 0);
    }

    #[test]
    fn existing_identical_content_is_adopted_not_duplicated() {
        let mut c = fresh();
        let (_, bytes) = FILES.iter().find(|(p, _)| p.starts_with("classes/")).unwrap();
        let v: Value = serde_json::from_slice(bytes).unwrap();
        c.execute("INSERT INTO custom_classes (data) VALUES (?1)", [v.to_string()]).unwrap();
        let report = seed(&mut c).unwrap();
        assert_eq!(report.adopted.len(), 1);
        let classes = FILES.iter().filter(|(p, _)| p.starts_with("classes/")).count() as i64;
        assert_eq!(count(&c, "custom_classes"), classes);
    }
}
