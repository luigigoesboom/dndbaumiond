//! Accounts, kept deliberately light: it's a server for friends, so there are no passwords.
//!
//! - Logging in = picking a name. A new name creates that player; an existing one logs in as them.
//!   Anyone who can reach the server can use any name, so keep it on your home network / VPN.
//! - The app gets a random bearer token so it remembers who you are; only its SHA-256 is stored.
//!   Sessions unused for 90 days expire.
//! - The very first player becomes admin and takes ownership of everything already in the
//!   database (e.g. a copied-over desktop dnd.sqlite).

use rand::rngs::OsRng;
use rand::RngCore;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::error::{ApiError, ApiResult};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub id: i64,
    pub username: String,
    pub is_admin: bool,
}

const SESSION_DAYS: i64 = 90;

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn token_hash(token: &str) -> String {
    hex(&Sha256::digest(token.as_bytes()))
}

pub fn validate_username(name: &str) -> ApiResult<String> {
    let name = name.trim();
    let ok_chars = name.chars().all(|c| c.is_alphanumeric() || " _.-".contains(c));
    if !(2..=32).contains(&name.chars().count()) || !ok_chars {
        return Err(ApiError::new(422, "Names are 2–32 letters, numbers, spaces, dots, dashes or underscores"));
    }
    Ok(name.to_string())
}

/// Starts a session and returns the token for the client (shown once, never stored).
pub fn create_session(conn: &Connection, user_id: i64) -> ApiResult<String> {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    let token = hex(&bytes);
    conn.execute("INSERT INTO sessions (token_hash, user_id) VALUES (?1, ?2)", params![token_hash(&token), user_id])?;
    Ok(token)
}

pub fn end_session(conn: &Connection, token: &str) -> ApiResult<()> {
    conn.execute("DELETE FROM sessions WHERE token_hash = ?1", [token_hash(token)])?;
    Ok(())
}

/// The user behind a token, or None when it's unknown or expired.
pub fn session_user(conn: &Connection, token: &str) -> ApiResult<Option<User>> {
    let hash = token_hash(token);
    let user = conn
        .query_row(
            &format!(
                "SELECT u.id, u.username, u.is_admin FROM sessions s JOIN users u ON u.id = s.user_id
                 WHERE s.token_hash = ?1 AND s.last_seen > datetime('now', '-{SESSION_DAYS} days')"
            ),
            [&hash],
            |r| Ok(User { id: r.get(0)?, username: r.get(1)?, is_admin: r.get(2)? }),
        )
        .optional()?;
    if user.is_some() {
        conn.execute(
            "UPDATE sessions SET last_seen = datetime('now')
             WHERE token_hash = ?1 AND last_seen < datetime('now', '-5 minutes')",
            [&hash],
        )?;
    }
    Ok(user)
}

pub fn require_user(conn: &Connection, token: Option<&str>) -> ApiResult<User> {
    match token {
        Some(t) => session_user(conn, t)?.ok_or_else(ApiError::unauthorized),
        None => Err(ApiError::unauthorized()),
    }
}

pub fn user_count(conn: &Connection) -> ApiResult<i64> {
    Ok(conn.query_row("SELECT count(*) FROM users", [], |r| r.get(0))?)
}

/// Logs in as `name`, creating that player if it's new. Returns the user and a session token.
pub fn login(conn: &mut Connection, name: &str) -> ApiResult<(User, String)> {
    let username = validate_username(name)?;
    let tx = conn.transaction()?;
    let existing = tx
        .query_row("SELECT id, username, is_admin FROM users WHERE username = ?1", [&username], |r| {
            Ok(User { id: r.get(0)?, username: r.get(1)?, is_admin: r.get(2)? })
        })
        .optional()?;
    let user = match existing {
        Some(u) => u,
        None => {
            let first = user_count(&tx)? == 0;
            // password_hash stays empty: there are no passwords (the column predates that decision).
            let id: i64 = tx.query_row(
                "INSERT INTO users (username, password_hash, is_admin) VALUES (?1, '', ?2) RETURNING id",
                params![username, first],
                |r| r.get(0),
            )?;
            if first {
                // Everything that was here before accounts existed (a copied desktop database) is theirs.
                tx.execute("UPDATE characters SET owner_id = ?1 WHERE owner_id IS NULL", [id])?;
                tx.execute(
                    "UPDATE images SET owner_id = ?1 WHERE owner_id IS NULL
                       AND id NOT IN (SELECT value FROM class_info, json_each(class_info.data, '$.pages'))",
                    [id],
                )?;
            }
            User { id, username, is_admin: first }
        }
    };
    let token = create_session(&tx, user.id)?;
    tx.commit()?;
    Ok((user, token))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_checked() {
        assert_eq!(validate_username("  Ana Lee ").unwrap(), "Ana Lee");
        assert!(validate_username("a").is_err());
        assert!(validate_username("<script>").is_err());
    }

    #[test]
    fn same_name_same_player_any_case() {
        let mut c = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        let (a, t1) = login(&mut c, "Domen").unwrap();
        let (b, t2) = login(&mut c, " domen ").unwrap();
        assert_eq!(a.id, b.id);
        assert!(a.is_admin);
        assert_ne!(t1, t2);
        let (other, _) = login(&mut c, "Ana").unwrap();
        assert!(!other.is_admin);
        assert_eq!(session_user(&c, &t2).unwrap().unwrap().username, "Domen");
        end_session(&c, &t2).unwrap();
        assert!(session_user(&c, &t2).unwrap().is_none());
    }
}
