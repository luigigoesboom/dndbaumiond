//! Accounts, kept deliberately light: it's a server for friends.
//!
//! - Logging in = picking your name and typing your PIN (4–8 digits). A new name creates that
//!   player with the PIN they type. A player from before PINs existed sets theirs on next login.
//! - Wrong PINs: each one waits a second, one at a time across the whole server (so guesses can't
//!   run in parallel), and five in a row lock that name for 15 minutes. The admin can clear a
//!   forgotten PIN. A 4-digit PIN is only safe because of that throttle: the stored hash is salted
//!   SHA-256, which wouldn't stop someone with a copy of the database.
//! - The app gets a random bearer token so it remembers who you are; only its SHA-256 is stored.
//!   Sessions unused for 90 days expire.
//! - The very first player becomes admin and takes ownership of everything already in the
//!   database (e.g. a copied-over desktop dnd.sqlite).

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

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

pub fn validate_pin(pin: &str) -> ApiResult<&str> {
    if !(4..=8).contains(&pin.len()) || !pin.bytes().all(|b| b.is_ascii_digit()) {
        return Err(ApiError::new(422, "A PIN is 4–8 digits"));
    }
    Ok(pin)
}

fn pin_digest(salt: &str, pin: &str) -> String {
    hex(&Sha256::digest(format!("{salt}:{pin}").as_bytes()))
}

/// "salt$digest", stored in users.password_hash ('' = no PIN yet).
pub fn hash_pin(pin: &str) -> String {
    let mut salt = [0u8; 16];
    OsRng.fill_bytes(&mut salt);
    let salt = hex(&salt);
    format!("{salt}${}", pin_digest(&salt, pin))
}

fn pin_matches(stored: &str, pin: &str) -> bool {
    match stored.split_once('$') {
        // Comparing digests of the digests keeps the time taken independent of where they differ.
        Some((salt, digest)) => Sha256::digest(pin_digest(salt, pin)) == Sha256::digest(digest),
        None => false,
    }
}

/// Slows down guessing PINs and the table password. See the module comment.
pub struct Throttle {
    pub delay: Duration,
    one_at_a_time: Mutex<()>,
    /// Lowercased name → (wrong PINs in a row, when the last one was).
    misses: Mutex<HashMap<String, (u32, Instant)>>,
}

const MAX_MISSES: u32 = 5;
const LOCKOUT: Duration = Duration::from_secs(15 * 60);

impl Default for Throttle {
    fn default() -> Self {
        Self { delay: Duration::from_secs(1), one_at_a_time: Mutex::new(()), misses: Mutex::new(HashMap::new()) }
    }
}

impl Throttle {
    /// Waits out the penalty for a wrong guess, queued behind every other wrong guess.
    pub fn penalty(&self) {
        let _turn = self.one_at_a_time.lock().unwrap_or_else(|e| e.into_inner());
        std::thread::sleep(self.delay);
    }

    fn misses(&self) -> std::sync::MutexGuard<'_, HashMap<String, (u32, Instant)>> {
        self.misses.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Err(429) while this name is locked out.
    pub fn check(&self, name: &str) -> ApiResult<()> {
        let mut misses = self.misses();
        let key = name.trim().to_lowercase();
        if let Some(&(count, last)) = misses.get(&key) {
            if last.elapsed() >= LOCKOUT {
                misses.remove(&key);
            } else if count >= MAX_MISSES {
                let minutes = (LOCKOUT - last.elapsed()).as_secs() / 60 + 1;
                return Err(ApiError::new(
                    429,
                    format!("Too many wrong PINs. Try again in {minutes} min, or ask the admin to reset it"),
                ));
            }
        }
        Ok(())
    }

    pub fn missed(&self, name: &str) {
        let mut misses = self.misses();
        let entry = misses.entry(name.trim().to_lowercase()).or_insert((0, Instant::now()));
        entry.0 += 1;
        entry.1 = Instant::now();
    }

    pub fn clear(&self, name: &str) {
        self.misses().remove(&name.trim().to_lowercase());
    }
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

/// Logs in as `name` with `pin`, creating that player if it's new (or setting the PIN of a player
/// who has none yet). A wrong PIN is a 401 "Wrong PIN". Returns the user and a session token.
pub fn login(conn: &mut Connection, name: &str, pin: &str) -> ApiResult<(User, String)> {
    let username = validate_username(name)?;
    let tx = conn.transaction()?;
    let existing = tx
        .query_row("SELECT id, username, is_admin, password_hash FROM users WHERE username = ?1", [&username], |r| {
            Ok((User { id: r.get(0)?, username: r.get(1)?, is_admin: r.get(2)? }, r.get::<_, String>(3)?))
        })
        .optional()?;
    let user = match existing {
        Some((u, stored)) if !stored.is_empty() => {
            if !pin_matches(&stored, pin) {
                return Err(ApiError::new(401, "Wrong PIN"));
            }
            u
        }
        Some((u, _)) => {
            tx.execute("UPDATE users SET password_hash = ?1 WHERE id = ?2", params![hash_pin(validate_pin(pin)?), u.id])?;
            u
        }
        None => {
            let hash = hash_pin(validate_pin(pin)?);
            let first = user_count(&tx)? == 0;
            let id: i64 = tx.query_row(
                "INSERT INTO users (username, password_hash, is_admin) VALUES (?1, ?2, ?3) RETURNING id",
                params![username, hash, first],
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

/// Changes your own PIN (needs the current one). Other computers stay logged in.
pub fn change_pin(conn: &Connection, user_id: i64, current: &str, new: &str) -> ApiResult<()> {
    let stored: String = conn.query_row("SELECT password_hash FROM users WHERE id = ?1", [user_id], |r| r.get(0))?;
    if !stored.is_empty() && !pin_matches(&stored, current) {
        return Err(ApiError::new(403, "That isn't your current PIN"));
    }
    conn.execute("UPDATE users SET password_hash = ?1 WHERE id = ?2", params![hash_pin(validate_pin(new)?), user_id])?;
    Ok(())
}

/// Admin: forgets a player's PIN and logs them out everywhere; they choose a new one at next login.
pub fn reset_pin(conn: &Connection, user_id: i64) -> ApiResult<()> {
    let n = conn.execute("UPDATE users SET password_hash = '' WHERE id = ?1", [user_id])?;
    if n == 0 {
        return Err(ApiError::not_found("No such player"));
    }
    conn.execute("DELETE FROM sessions WHERE user_id = ?1", [user_id])?;
    Ok(())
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
        let (a, t1) = login(&mut c, "Domen", "1234").unwrap();
        let (b, t2) = login(&mut c, " domen ", "1234").unwrap();
        assert_eq!(a.id, b.id);
        assert!(a.is_admin);
        assert_ne!(t1, t2);
        assert_eq!(login(&mut c, "Domen", "4321").unwrap_err().status, 401);
        let (other, _) = login(&mut c, "Ana", "0000").unwrap();
        assert!(!other.is_admin);
        assert_eq!(session_user(&c, &t2).unwrap().unwrap().username, "Domen");
        end_session(&c, &t2).unwrap();
        assert!(session_user(&c, &t2).unwrap().is_none());
    }

    #[test]
    fn pins() {
        assert!(validate_pin("123").is_err());
        assert!(validate_pin("12a4").is_err());
        assert!(validate_pin("123456789").is_err());
        let h = hash_pin("2468");
        assert!(pin_matches(&h, "2468"));
        assert!(!pin_matches(&h, "2469"));
        assert_ne!(h, hash_pin("2468")); // salted

        let mut c = crate::db::open(std::path::Path::new(":memory:")).unwrap();
        // A new player needs a valid PIN.
        assert_eq!(login(&mut c, "Ana", "12").unwrap_err().status, 422);
        let (ana, t) = login(&mut c, "Ana", "1111").unwrap();
        assert_eq!(change_pin(&c, ana.id, "9999", "2222").unwrap_err().status, 403);
        change_pin(&c, ana.id, "1111", "2222").unwrap();
        assert!(login(&mut c, "Ana", "2222").is_ok());
        // Reset: logged out everywhere, and the next login picks the PIN.
        reset_pin(&c, ana.id).unwrap();
        assert!(session_user(&c, &t).unwrap().is_none());
        login(&mut c, "Ana", "3333").unwrap();
        assert_eq!(login(&mut c, "Ana", "2222").unwrap_err().status, 401);
    }

    #[test]
    fn lockout_after_five_misses() {
        let th = Throttle::default();
        for _ in 0..4 {
            th.missed("Ana");
        }
        assert!(th.check("ana").is_ok());
        th.missed(" ANA ");
        assert_eq!(th.check("Ana").unwrap_err().status, 429);
        assert!(th.check("Bo").is_ok());
        th.clear("Ana");
        assert!(th.check("Ana").is_ok());
    }
}
