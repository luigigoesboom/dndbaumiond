//! SQLite connection + schema migrations. The schema is identical to the old
//! Express server's, so an existing `dnd.sqlite` opens unchanged.

use std::path::Path;

use rusqlite::Connection;

/// Append-only list. Index + 1 is the schema version stored in PRAGMA user_version.
/// Never edit a migration that has shipped; add a new one instead.
const MIGRATIONS: &[&str] = &[
    r"
    CREATE TABLE characters (
      id         INTEGER PRIMARY KEY,
      data       TEXT NOT NULL CHECK (json_valid(data)),
      -- Generated columns let us list/sort/filter without parsing JSON.
      name       TEXT    GENERATED ALWAYS AS (json_extract(data, '$.name')) VIRTUAL,
      race       TEXT    GENERATED ALWAYS AS (json_extract(data, '$.race')) VIRTUAL,
      class_name TEXT    GENERATED ALWAYS AS (json_extract(data, '$.className')) VIRTUAL,
      level      INTEGER GENERATED ALWAYS AS (json_extract(data, '$.level')) VIRTUAL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX characters_updated_at ON characters (updated_at DESC);
    ",
    r"
    -- v2: user-defined classes (shared/customClass.ts CustomClassFile as JSON).
    CREATE TABLE custom_classes (
      id         INTEGER PRIMARY KEY,
      data       TEXT NOT NULL CHECK (json_valid(data)),
      name       TEXT GENERATED ALWAYS AS (json_extract(data, '$.name')) VIRTUAL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    ",
    r"
    -- v3: user-defined spell collections (shared/customSpells.ts SpellCollectionFile as JSON).
    CREATE TABLE spell_collections (
      id         INTEGER PRIMARY KEY,
      data       TEXT NOT NULL CHECK (json_valid(data)),
      name       TEXT GENERATED ALWAYS AS (json_extract(data, '$.name')) VIRTUAL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    ",
    r"
    -- v4: optimistic concurrency. Every save bumps the version; a save based on an
    -- older version is rejected (409) instead of silently overwriting newer edits.
    ALTER TABLE characters ADD COLUMN version INTEGER NOT NULL DEFAULT 0;
    ",
    r"
    -- v5: pictures (e.g. a companion's stat sheet) as data: URLs, kept out of the character JSON.
    CREATE TABLE images (
      id         INTEGER PRIMARY KEY,
      data_url   TEXT NOT NULL CHECK (data_url LIKE 'data:image/%'),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    ",
    r"
    -- v6: class info documents (shared/classInfo.ts ClassInfoFile as JSON: a name and page image ids).
    CREATE TABLE class_info (
      id         INTEGER PRIMARY KEY,
      data       TEXT NOT NULL CHECK (json_valid(data)),
      name       TEXT GENERATED ALWAYS AS (json_extract(data, '$.name')) VIRTUAL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    ",
    r"
    -- v7: what built-in content (content/ in the repo) was last written, so app updates can refresh
    -- what you haven't touched and never re-add what you deleted (src-tauri/src/seed.rs).
    CREATE TABLE builtin_seed (
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      data TEXT NOT NULL,
      PRIMARY KEY (kind, name)
    );
    ",
    r"
    -- v8: multiplayer (the server, server/). Unused by the offline desktop app, so a desktop
    -- dnd.sqlite can be copied to the server as-is; the first account then owns everything in it.
    CREATE TABLE users (
      id            INTEGER PRIMARY KEY,
      username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      is_admin      INTEGER NOT NULL DEFAULT 0,
      created_at    TEXT NOT NULL DEFAULT (datetime('now'))
    );
    -- Only a SHA-256 of each login token is stored.
    CREATE TABLE sessions (
      token_hash TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_seen  TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE campaigns (
      id          INTEGER PRIMARY KEY,
      name        TEXT NOT NULL,
      invite_code TEXT NOT NULL UNIQUE,
      created_at  TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE campaign_members (
      campaign_id INTEGER NOT NULL REFERENCES campaigns (id) ON DELETE CASCADE,
      user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      role        TEXT NOT NULL CHECK (role IN ('dm', 'player')),
      joined_at   TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (campaign_id, user_id)
    );
    CREATE INDEX campaign_members_user ON campaign_members (user_id);
    ALTER TABLE characters ADD COLUMN owner_id INTEGER REFERENCES users (id) ON DELETE SET NULL;
    ALTER TABLE characters ADD COLUMN campaign_id INTEGER REFERENCES campaigns (id) ON DELETE SET NULL;
    CREATE INDEX characters_owner ON characters (owner_id);
    CREATE INDEX characters_campaign ON characters (campaign_id);
    ALTER TABLE images ADD COLUMN owner_id INTEGER REFERENCES users (id) ON DELETE SET NULL;
    -- The shared roll log of a campaign. entry = the client's LogEntry JSON (src/roll/RollContext.tsx).
    CREATE TABLE rolls (
      id           INTEGER PRIMARY KEY,
      campaign_id  INTEGER NOT NULL REFERENCES campaigns (id) ON DELETE CASCADE,
      user_id      INTEGER REFERENCES users (id) ON DELETE SET NULL,
      character_id INTEGER REFERENCES characters (id) ON DELETE SET NULL,
      entry        TEXT NOT NULL CHECK (json_valid(entry)),
      created_at   TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX rolls_campaign ON rolls (campaign_id, id DESC);
    ",
    // v9: players now have PINs (in users.password_hash). Logins made without one end here, and
    // anything already in password_hash (from before the name-only logins) is cleared, so everyone
    // chooses their PIN at their next login.
    r"
    DELETE FROM sessions;
    UPDATE users SET password_hash = '';
    ",
    // v10: notes (server/src/notes.rs). A note belongs to a character or to a campaign.
    r"
    CREATE TABLE notes (
      id           INTEGER PRIMARY KEY,
      author_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      character_id INTEGER REFERENCES characters (id) ON DELETE CASCADE,
      campaign_id  INTEGER REFERENCES campaigns (id) ON DELETE CASCADE,
      title        TEXT NOT NULL DEFAULT '',
      body         TEXT NOT NULL DEFAULT '',
      images       TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(images)),
      share_all    INTEGER NOT NULL DEFAULT 0,
      created_at   TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK ((character_id IS NULL) <> (campaign_id IS NULL))
    );
    CREATE INDEX notes_character ON notes (character_id);
    CREATE INDEX notes_campaign ON notes (campaign_id);
    CREATE INDEX notes_author ON notes (author_id);
    CREATE TABLE note_shares (
      note_id INTEGER NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      PRIMARY KEY (note_id, user_id)
    );
    CREATE TABLE note_reads (
      note_id INTEGER NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      PRIMARY KEY (note_id, user_id)
    );
    ",
];

pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.pragma_update_and_check(None, "journal_mode", "WAL", |_| Ok(()))?;
    conn.pragma_update(None, "foreign_keys", true)?;
    migrate(&conn)?;
    Ok(conn)
}

fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    let current: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(current.max(0) as usize) {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", (i + 1) as i64)?;
        tx.commit()?;
        eprintln!("[db] migrated to v{}", i + 1);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_a_fresh_database_to_the_latest_version() {
        let conn = open(Path::new(":memory:")).unwrap();
        let v: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(v, MIGRATIONS.len() as i64);
        // Running again must be a no-op.
        migrate(&conn).unwrap();
    }
}
