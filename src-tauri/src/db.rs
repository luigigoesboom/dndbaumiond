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
    // v11: notes become notebooks (server/src/notes.rs): sections (coloured tabs, shared as a whole)
    // holding rich-text pages. Existing notes move in: unshared ones into a "Notes" section per
    // notebook, each shared one into a section of its own with the same sharing. Pages keep the
    // note's id, so "opened" marks carry over.
    r"
    CREATE TABLE note_sections (
      id           INTEGER PRIMARY KEY,
      author_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      character_id INTEGER REFERENCES characters (id) ON DELETE CASCADE,
      campaign_id  INTEGER REFERENCES campaigns (id) ON DELETE CASCADE,
      name         TEXT NOT NULL,
      color        TEXT NOT NULL DEFAULT 'red',
      icon         TEXT NOT NULL DEFAULT '',
      position     INTEGER NOT NULL DEFAULT 0,
      share_all    INTEGER NOT NULL DEFAULT 0,
      created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
      updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
      CHECK ((character_id IS NULL) <> (campaign_id IS NULL))
    );
    CREATE INDEX note_sections_character ON note_sections (character_id);
    CREATE INDEX note_sections_campaign ON note_sections (campaign_id);
    CREATE INDEX note_sections_author ON note_sections (author_id);
    CREATE TABLE section_shares (
      section_id INTEGER NOT NULL REFERENCES note_sections (id) ON DELETE CASCADE,
      user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      PRIMARY KEY (section_id, user_id)
    );
    CREATE TABLE note_pages (
      id         INTEGER PRIMARY KEY,
      section_id INTEGER NOT NULL REFERENCES note_sections (id) ON DELETE CASCADE,
      title      TEXT NOT NULL DEFAULT '',
      content    TEXT NOT NULL CHECK (json_valid(content)),
      text       TEXT NOT NULL DEFAULT '',
      images     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(images)),
      position   INTEGER NOT NULL DEFAULT 0,
      indent     INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now'))
    );
    CREATE INDEX note_pages_section ON note_pages (section_id, position);
    CREATE TABLE page_reads (
      page_id INTEGER NOT NULL REFERENCES note_pages (id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      read_at TEXT NOT NULL,
      PRIMARY KEY (page_id, user_id)
    );

    INSERT INTO note_sections (author_id, character_id, campaign_id, name, color, position)
    SELECT DISTINCT n.author_id, n.character_id, n.campaign_id, 'Notes', 'red', 0 FROM notes n
    WHERE n.share_all = 0 AND NOT EXISTS (SELECT 1 FROM note_shares x WHERE x.note_id = n.id);
    -- Shared notes get a section each, marked with position = -note id until the pages are in.
    INSERT INTO note_sections (author_id, character_id, campaign_id, name, color, position, share_all)
    SELECT n.author_id, n.character_id, n.campaign_id,
           CASE WHEN trim(n.title) = '' THEN 'Shared note' ELSE n.title END, 'blue', -n.id, n.share_all
    FROM notes n
    WHERE n.share_all = 1 OR EXISTS (SELECT 1 FROM note_shares x WHERE x.note_id = n.id);
    INSERT INTO section_shares (section_id, user_id)
    SELECT s.id, x.user_id FROM note_shares x JOIN note_sections s ON s.position = -x.note_id;
    INSERT INTO note_pages (id, section_id, title, content, text, images, position, created_at, updated_at)
    SELECT n.id,
           COALESCE((SELECT s.id FROM note_sections s WHERE s.position = -n.id),
                    (SELECT s.id FROM note_sections s WHERE s.position = 0 AND s.name = 'Notes' AND s.author_id = n.author_id
                       AND s.character_id IS n.character_id AND s.campaign_id IS n.campaign_id)),
           n.title,
           json_object('type', 'doc', 'content', json((SELECT json_group_array(json(b)) FROM (
               SELECT json_object('type', 'paragraph', 'content',
                   json(CASE WHEN n.body = '' THEN '[]' ELSE json_array(json_object('type', 'text', 'text', n.body)) END)) AS b
               UNION ALL
               SELECT json_object('type', 'noteImage', 'attrs', json_object('id', j.value)) FROM json_each(n.images) j)))),
           n.body, n.images, n.id, n.created_at, n.updated_at
    FROM notes n;
    INSERT INTO page_reads (page_id, user_id, read_at)
    SELECT note_id, user_id, strftime('%Y-%m-%d %H:%M:%f', 'now') FROM note_reads;
    UPDATE note_sections SET position = 0 WHERE position < 0;
    DROP TABLE note_reads;
    DROP TABLE note_shares;
    DROP TABLE notes;
    ",
    // v12: the initiative tracker, one per campaign (server/src/party.rs).
    r"
    ALTER TABLE campaigns ADD COLUMN initiative TEXT CHECK (initiative IS NULL OR json_valid(initiative));
    ",
    // v13: subclasses for any class, SRD or custom (shared/customSubclass.ts SubclassFile as JSON).
    r"
    CREATE TABLE custom_subclasses (
      id         INTEGER PRIMARY KEY,
      data       TEXT NOT NULL CHECK (json_valid(data)),
      name       TEXT GENERATED ALWAYS AS (json_extract(data, '$.name')) VIRTUAL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    ",
    // v14: server settings the admin changes in the app, e.g. the Anthropic key for Read from screenshot.
    r"
    CREATE TABLE settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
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

    #[test]
    fn notes_move_into_notebooks() {
        // A database from before notebooks (v10) with a private and a shared note.
        let conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", true).unwrap();
        for sql in &MIGRATIONS[..10] {
            conn.execute_batch(sql).unwrap();
        }
        conn.pragma_update(None, "user_version", 10).unwrap();
        conn.execute_batch(
            "INSERT INTO users (id, username, password_hash) VALUES (1, 'Ana', ''), (2, 'Bo', '');
             INSERT INTO campaigns (id, name, invite_code) VALUES (1, 'Table', 'ABCDEFGH');
             INSERT INTO characters (id, data, owner_id, campaign_id) VALUES (1, '{\"name\":\"Vex\"}', 1, 1);
             INSERT INTO images (id, data_url, owner_id) VALUES (9, 'data:image/png;base64,AA', 1);
             INSERT INTO notes (id, author_id, character_id, title, body, images) VALUES (5, 1, 1, 'Diary', 'Line one\nLine two', '[9]');
             INSERT INTO notes (id, author_id, character_id, title, body) VALUES (6, 1, 1, 'Map', '');
             INSERT INTO note_shares (note_id, user_id) VALUES (6, 2);
             INSERT INTO note_reads (note_id, user_id) VALUES (6, 2);",
        )
        .unwrap();
        migrate(&conn).unwrap();

        let sections: Vec<(String, i64, i64)> = conn
            .prepare("SELECT name, position, (SELECT count(*) FROM section_shares WHERE section_id = s.id) FROM note_sections s ORDER BY id")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(sections, vec![("Notes".to_string(), 0, 0), ("Map".to_string(), 0, 1)]);
        let content: String = conn.query_row("SELECT content FROM note_pages WHERE id = 5", [], |r| r.get(0)).unwrap();
        let doc: serde_json::Value = serde_json::from_str(&content).unwrap();
        assert_eq!(doc["content"][0]["content"][0]["text"], "Line one\nLine two");
        assert_eq!(doc["content"][1]["type"], "noteImage");
        assert_eq!(doc["content"][1]["attrs"]["id"], 9);
        let reads: i64 = conn.query_row("SELECT count(*) FROM page_reads WHERE page_id = 6 AND user_id = 2", [], |r| r.get(0)).unwrap();
        assert_eq!(reads, 1);
        let old: i64 = conn.query_row("SELECT count(*) FROM sqlite_master WHERE name = 'notes'", [], |r| r.get(0)).unwrap();
        assert_eq!(old, 0);
    }
}
