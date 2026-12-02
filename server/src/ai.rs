//! Read from screenshot: pictures of a spell, subclass or class go to Claude, which fills in one of
//! the library templates (src/ScreenshotReader.tsx sends the instructions, built in
//! shared/screenshotImport.ts). The result is only a draft: it opens in the library editor and
//! nothing is saved until a curator presses Save.
//!
//! A read can take a few minutes, longer than a proxy like Cloudflare keeps a request open, so it
//! runs as a job: `ai_read_start` returns an id and `ai_read_result` is polled until it's done.
//! Only curators (the admin, DMs) can start one.
//!
//! The Anthropic key: the admin enters it in the app (`ai_key_set`, kept in the settings table), or
//! it comes from the ANTHROPIC_API_KEY environment variable. The app's one wins. It never leaves
//! the server: `ai_key_status` only says where it's from and its last four characters.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use rand::RngCore;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth;
use crate::error::{ApiError, ApiResult};
use crate::AppState;

const MODEL: &str = "claude-opus-5-5";
const MAX_IMAGES: usize = 10;
/// The API takes images up to 5 MB; the page sends them scaled down to well under that.
const MAX_IMAGE_BASE64: usize = 5 * 1024 * 1024;
const MAX_INSTRUCTIONS: usize = 60_000;
/// Finished results nobody collected are dropped after this.
const KEEP: Duration = Duration::from_secs(30 * 60);

enum Outcome {
    Running,
    Done(String),
    Failed(u16, String),
}

struct Job {
    user: i64,
    started: Instant,
    outcome: Outcome,
}

#[derive(Default)]
pub struct Jobs(Mutex<HashMap<String, Job>>);

impl Jobs {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Job>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Picture {
    media_type: String,
    data: String,
}

#[derive(Deserialize)]
struct StartArgs {
    instructions: String,
    images: Vec<Picture>,
}

#[derive(Deserialize)]
struct ResultArgs {
    id: String,
}

#[derive(Deserialize)]
struct KeyArgs {
    /// Empty or missing removes the app's key.
    key: Option<String>,
}

const KEY_SETTING: &str = "anthropic_api_key";

fn stored_key(conn: &rusqlite::Connection) -> ApiResult<Option<String>> {
    use rusqlite::OptionalExtension;
    Ok(conn.query_row("SELECT value FROM settings WHERE key = ?1", [KEY_SETTING], |r| r.get(0)).optional()?)
}

fn env_key() -> Option<String> {
    std::env::var("ANTHROPIC_API_KEY").ok().map(|k| k.trim().to_string()).filter(|k| !k.is_empty())
}

/// The key to use and where it's from.
fn api_key(conn: &rusqlite::Connection) -> ApiResult<Option<(String, &'static str)>> {
    Ok(stored_key(conn)?.map(|k| (k, "app")).or_else(|| env_key().map(|k| (k, "server"))))
}

fn key_status(conn: &rusqlite::Connection) -> ApiResult<Value> {
    Ok(match api_key(conn)? {
        Some((key, source)) => {
            let hint: String = key.chars().skip(key.chars().count().saturating_sub(4)).collect();
            json!({ "configured": true, "source": source, "hint": hint })
        }
        None => json!({ "configured": false, "source": Value::Null, "hint": Value::Null }),
    })
}

fn arg<T: serde::de::DeserializeOwned>(args: Value) -> ApiResult<T> {
    serde_json::from_value(args).map_err(|e| ApiError::bad_request(format!("Bad arguments: {e}")))
}

/// Runs a database step off the async workers.
async fn blocking<T: Send + 'static>(
    state: &Arc<AppState>,
    f: impl FnOnce(&rusqlite::Connection) -> ApiResult<T> + Send + 'static,
) -> ApiResult<T> {
    let state = state.clone();
    tokio::task::spawn_blocking(move || f(&state.conn())).await.map_err(|_| ApiError::new(500, "The server hit a problem"))?
}

/// The `ai_*` commands (routed here from rpc::handle).
pub async fn handle(state: Arc<AppState>, command: &str, token: Option<String>, args: Value) -> ApiResult<Value> {
    let command = command.to_string();
    let who = command.clone();
    // Who's asking, whether they may, and (for a read) the key, in one trip to the database.
    let (user, key) = blocking(&state, move |conn| {
        let user = auth::require_user(conn, token.as_deref())?;
        match who.as_str() {
            "ai_read_start" | "ai_key_status" => crate::rpc::require_curator(conn, &user)?,
            "ai_key_set" if !user.is_admin => return Err(ApiError::forbidden("Only the admin can change the key")),
            _ => {}
        }
        let key = if who == "ai_read_start" { api_key(conn)?.map(|(k, _)| k) } else { None };
        Ok((user.id, key))
    })
    .await?;

    match command.as_str() {
        "ai_read_start" => start_read(state, user, key, arg(args)?),
        "ai_read_result" => read_result(&state, user, arg(args)?),
        "ai_key_status" => blocking(&state, key_status).await,
        "ai_key_set" => set_key(&state, arg(args)?).await,
        _ => Err(ApiError::not_found(format!("Unknown command {command}"))),
    }
}

/// Saves (after checking it with Anthropic) or removes the app's key.
async fn set_key(state: &Arc<AppState>, a: KeyArgs) -> ApiResult<Value> {
    let key = a.key.map(|k| k.trim().to_string()).filter(|k| !k.is_empty());
    if let Some(k) = &key {
        if k.len() > 300 || !k.starts_with("sk-ant-") {
            return Err(ApiError::bad_request("That doesn't look like an Anthropic API key (they start with sk-ant-)."));
        }
        check_key(k).await?;
    }
    blocking(state, move |conn| {
        match &key {
            Some(k) => conn.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                [KEY_SETTING, k.as_str()],
            )?,
            None => conn.execute("DELETE FROM settings WHERE key = ?1", [KEY_SETTING])?,
        };
        key_status(conn)
    })
    .await
}

/// Asks Anthropic whether the key works (listing models costs nothing).
async fn check_key(key: &str) -> ApiResult<()> {
    let res = client()
        .get("https://api.anthropic.com/v1/models?limit=1")
        .header("x-api-key", key)
        .header("anthropic-version", "2023-06-01")
        .send()
        .await
        .map_err(|e| ApiError::new(502, format!("Couldn't reach Anthropic to check the key: {e}")))?;
    match res.status().as_u16() {
        200..=299 => Ok(()),
        401 | 403 => Err(ApiError::bad_request("Anthropic didn't accept that key. Check you copied all of it.")),
        s => Err(ApiError::new(502, format!("Anthropic couldn't check the key right now ({s}). Try again in a minute."))),
    }
}

fn start_read(state: Arc<AppState>, user: i64, key: Option<String>, a: StartArgs) -> ApiResult<Value> {
    if a.images.is_empty() {
        return Err(ApiError::bad_request("Add at least one picture."));
    }
    if a.images.len() > MAX_IMAGES {
        return Err(ApiError::bad_request(format!("At most {MAX_IMAGES} pictures at a time.")));
    }
    for p in &a.images {
        if !matches!(p.media_type.as_str(), "image/png" | "image/jpeg" | "image/webp" | "image/gif") {
            return Err(ApiError::bad_request("Pictures must be PNG, JPEG, WebP or GIF."));
        }
        if p.data.len() > MAX_IMAGE_BASE64 {
            return Err(ApiError::bad_request("A picture is too large. Try a smaller screenshot."));
        }
    }
    if a.instructions.len() > MAX_INSTRUCTIONS {
        return Err(ApiError::bad_request("The instructions are too long."));
    }
    let key = key.ok_or_else(|| ApiError::new(503, "Reading screenshots isn't set up yet: the admin needs to add an Anthropic API key."))?;

    let mut bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut bytes);
    let id: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    {
        let mut jobs = state.ai_jobs.lock();
        jobs.retain(|_, j| j.started.elapsed() < KEEP);
        if jobs.values().any(|j| j.user == user && matches!(j.outcome, Outcome::Running)) {
            return Err(ApiError::new(429, "You already have a read running. Wait for it to finish."));
        }
        jobs.insert(id.clone(), Job { user, started: Instant::now(), outcome: Outcome::Running });
    }

    let job = id.clone();
    tokio::spawn(async move {
        let outcome = match ask_claude(&key, &a.instructions, &a.images).await {
            Ok(text) => Outcome::Done(text),
            Err(e) => {
                eprintln!("[ai] read failed: {} {}", e.status, e.error);
                Outcome::Failed(e.status, e.error)
            }
        };
        if let Some(j) = state.ai_jobs.lock().get_mut(&job) {
            j.outcome = outcome;
        }
    });
    Ok(json!({ "id": id }))
}

fn read_result(state: &AppState, user: i64, a: ResultArgs) -> ApiResult<Value> {
    let mut jobs = state.ai_jobs.lock();
    let not_found = || ApiError::not_found("That read isn't there any more. Try again.");
    let job = jobs.get(&a.id).filter(|j| j.user == user).ok_or_else(not_found)?;
    if matches!(job.outcome, Outcome::Running) {
        return Ok(json!({ "done": false, "seconds": job.started.elapsed().as_secs() }));
    }
    match jobs.remove(&a.id).ok_or_else(not_found)?.outcome {
        Outcome::Done(text) => Ok(json!({ "done": true, "text": text })),
        Outcome::Failed(status, error) => Err(ApiError::new(status, error)),
        Outcome::Running => unreachable!(),
    }
}

fn client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder().timeout(Duration::from_secs(10 * 60)).build().expect("HTTP client")
    })
}

async fn ask_claude(key: &str, instructions: &str, images: &[Picture]) -> ApiResult<String> {
    let mut content: Vec<Value> = images
        .iter()
        .map(|p| json!({ "type": "image", "source": { "type": "base64", "media_type": p.media_type, "data": p.data } }))
        .collect();
    content.push(json!({ "type": "text", "text": "Read these pictures and reply with the JSON object." }));
    let body = json!({
        "model": MODEL,
        "max_tokens": 32000,
        // Reading rules text accurately is worth the extra thinking.
        "output_config": { "effort": "high" },
        // If a safety check declines the request, the API retries it on a fallback model.
        "fallbacks": "default",
        "system": instructions,
        "messages": [{ "role": "user", "content": content }],
    });
    let res = client()
        .post("https://api.anthropic.com/v1/messages")
        .header("x-api-key", key)
        .header("anthropic-version", "2023-06-01")
        .header("anthropic-beta", "server-side-fallback-2026-07-01")
        .header("content-type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .map_err(|e| ApiError::new(502, format!("Couldn't reach Claude: {e}")))?;
    let status = res.status().as_u16();
    let reply = json_or_null(res).await;
    if !(200..300).contains(&status) {
        let message = reply.pointer("/error/message").and_then(Value::as_str).unwrap_or("no details");
        return Err(match status {
            401 | 403 => ApiError::new(503, "Anthropic rejected the API key. The admin can enter a new one on this page."),
            429 => ApiError::new(429, "Claude is busy right now. Try again in a minute."),
            529 => ApiError::new(503, "Claude is overloaded right now. Try again in a minute."),
            _ => ApiError::new(502, format!("Claude couldn't read it ({status}): {message}")),
        });
    }
    match reply.get("stop_reason").and_then(Value::as_str) {
        Some("refusal") => return Err(ApiError::new(422, "Claude declined to read these pictures.")),
        Some("max_tokens") => {
            return Err(ApiError::new(422, "The result was too long to finish. Try fewer pages at a time."))
        }
        _ => {}
    }
    let text: String = reply
        .get("content")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|b| b.get("type").and_then(Value::as_str) == Some("text"))
        .filter_map(|b| b.get("text").and_then(Value::as_str))
        .collect();
    if text.trim().is_empty() {
        return Err(ApiError::new(502, "Claude didn't send anything back. Try again."));
    }
    Ok(text)
}

/// The response body as JSON, or null when it isn't JSON (a proxy's error page, say).
async fn json_or_null(res: reqwest::Response) -> Value {
    match res.bytes().await {
        Ok(b) => serde_json::from_slice(&b).unwrap_or(Value::Null),
        Err(_) => Value::Null,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use crate::rpc::dispatch;

    fn login(s: &AppState, name: &str) -> String {
        let r = dispatch(s, "auth_login", None, json!({ "username": name, "pin": "1234" })).unwrap();
        r["token"].as_str().unwrap().to_string()
    }

    #[tokio::test]
    async fn only_curators_start_reads_and_only_their_owner_collects_them() {
        let mut s = AppState::new(db::open(std::path::Path::new(":memory:")).unwrap());
        s.throttle.delay = Duration::ZERO;
        let s = Arc::new(s);
        let admin = login(&s, "Dm"); // the first player is the admin
        let player = login(&s, "Ana");
        let start = |t: &str, images: Value| {
            handle(s.clone(), "ai_read_start", Some(t.to_string()), json!({ "instructions": "x", "images": images }))
        };
        let picture = json!([{ "mediaType": "image/png", "data": "AAAA" }]);
        assert_eq!(start(&player, picture.clone()).await.unwrap_err().status, 403);
        assert_eq!(start(&admin, json!([])).await.unwrap_err().status, 400);
        let svg = json!([{ "mediaType": "image/svg+xml", "data": "AAAA" }]);
        assert_eq!(start(&admin, svg).await.unwrap_err().status, 400);
        let missing = handle(s.clone(), "ai_read_result", Some(player.clone()), json!({ "id": "nope" })).await;
        assert_eq!(missing.unwrap_err().status, 404);
        assert_eq!(handle(s.clone(), "ai_read_result", None, json!({ "id": "nope" })).await.unwrap_err().status, 401);

        // Only the admin changes the key; a key is checked for its shape before Anthropic is asked.
        let set = |t: &str, key: &str| handle(s.clone(), "ai_key_set", Some(t.to_string()), json!({ "key": key }));
        assert_eq!(set(&player, "sk-ant-x").await.unwrap_err().status, 403);
        assert_eq!(set(&admin, "not-a-key").await.unwrap_err().status, 400);
        assert_eq!(handle(s.clone(), "ai_key_status", Some(player.clone()), json!({})).await.unwrap_err().status, 403);
        // A key saved in the app wins, and only its last four characters are ever shown.
        s.conn().execute("INSERT INTO settings (key, value) VALUES (?1, 'sk-ant-secret-wxyz')", [KEY_SETTING]).unwrap();
        let status = handle(s.clone(), "ai_key_status", Some(admin.clone()), json!({})).await.unwrap();
        assert_eq!(status, json!({ "configured": true, "source": "app", "hint": "wxyz" }));
        let removed = handle(s.clone(), "ai_key_set", Some(admin.clone()), json!({ "key": "" })).await.unwrap();
        assert_ne!(removed["source"], "app");
    }
}
