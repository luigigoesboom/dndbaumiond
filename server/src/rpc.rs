//! POST /api/rpc/{command} with the arguments as a JSON object: the same command names and
//! arguments the desktop app used to send to its local Rust side, plus accounts and campaigns.
//! Every command except auth_status and auth_login needs `Authorization: Bearer <token>`.
//! Logging in takes a name and PIN (see auth.rs); the admin can list players and reset a PIN.
//!
//! Who may do what:
//! - Characters: the owner sees and edits them. Everyone in the character's campaign sees it;
//!   the campaign's DMs edit it too. Only the owner deletes it.
//! - Libraries (custom classes, spell collections, Class info): everyone reads; the admin and
//!   anyone who DMs a campaign edits.
//! - Images: you can open a picture if you uploaded it, it's built in, or something you can see
//!   uses it (a character, Class info, a notebook page). Documents may only start using pictures their
//!   writer uploaded, so nobody can expose someone else's picture by pointing at its id. The
//!   uploader, curators (for built-in pictures) and the admin delete.
//! - Notebooks (sections and pages): see notes.rs.

use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{header, HeaderMap};
use axum::response::{IntoResponse, Response};
use axum::Json;
use rand::Rng;
use rusqlite::{params, Connection, OptionalExtension, Params};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::{self, User};
use crate::error::{ApiError, ApiResult};
use crate::live::Event;
use crate::notes;
use crate::party;
use crate::AppState;

pub async fn handle(
    State(state): State<Arc<AppState>>,
    Path(command): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(str::to_string);
    let args: Value = if body.is_empty() {
        json!({})
    } else {
        match serde_json::from_slice(&body) {
            Ok(v) => v,
            Err(_) => return ApiError::bad_request("The request isn't valid JSON").into_response(),
        }
    };
    // Reading a screenshot waits on Claude, not SQLite, so it stays on the async side.
    if command.starts_with("ai_") {
        return match crate::ai::handle(state, &command, token, args).await {
            Ok(value) => Json(value).into_response(),
            Err(e) => e.into_response(),
        };
    }
    // SQLite and the wrong-guess penalty block, so the whole command runs off the async workers.
    let result = tokio::task::spawn_blocking(move || dispatch(&state, &command, token.as_deref(), args)).await;
    match result {
        Ok(Ok(value)) => Json(value).into_response(),
        Ok(Err(e)) => e.into_response(),
        Err(e) => {
            eprintln!("[rpc] {e}");
            ApiError::new(500, "The server hit a problem").into_response()
        }
    }
}

fn arg<T: DeserializeOwned>(args: Value) -> ApiResult<T> {
    serde_json::from_value(args).map_err(|e| ApiError::bad_request(format!("Bad arguments: {e}")))
}

fn ok() -> ApiResult<Value> {
    Ok(Value::Null)
}

pub fn dispatch(state: &AppState, command: &str, token: Option<&str>, args: Value) -> ApiResult<Value> {
    match command {
        "auth_status" => {
            let a: StatusArgs = arg(args)?;
            let conn = state.conn();
            let user = match token {
                Some(t) => auth::session_user(&conn, t)?,
                None => None,
            };
            // The login screen offers everyone's name to click, once you're past the table password.
            let unlocked = password_ok(state, a.password.as_deref());
            let players: Vec<Value> = if unlocked {
                query_json(
                    &conn,
                    "SELECT json_object('name', username, 'hasPin', json(CASE WHEN password_hash <> '' THEN 'true' ELSE 'false' END))
                     FROM users ORDER BY username COLLATE NOCASE",
                    [],
                )?
            } else {
                Vec::new()
            };
            Ok(json!({
                "passwordRequired": state.password.is_some(),
                "unlocked": unlocked,
                "needsSetup": unlocked && auth::user_count(&conn)? == 0,
                "players": players,
                "user": user,
            }))
        }
        "auth_login" => login(state, arg(args)?),
        _ => {
            let user = auth::require_user(&state.conn(), token)?;
            match command {
                "auth_logout" => {
                    auth::end_session(&state.conn(), token.unwrap_or_default())?;
                    ok()
                }
                "auth_me" => {
                    // canCurate: may edit the shared libraries (the app hides those buttons otherwise).
                    let mut me = json!(user);
                    me["canCurate"] = json!(can_curate(&state.conn(), &user)?);
                    Ok(me)
                }
                "auth_set_pin" => {
                    let a: SetPinArgs = arg(args)?;
                    let result = auth::change_pin(&state.conn(), user.id, &a.current, &a.pin);
                    if result.as_ref().is_err_and(|e| e.status == 403) {
                        state.throttle.penalty();
                    }
                    result.and_then(|_| ok())
                }
                _ => {
                    let conn = state.conn();
                    signed_in(state, &conn, &user, command, args)
                }
            }
        }
    }
}

/// Commands that only touch the database (the lock is held for the whole command).
fn signed_in(state: &AppState, conn: &Connection, user: &User, command: &str, args: Value) -> ApiResult<Value> {
    match command {
        "characters_list" => characters_list(conn, user),
        "character_get" => {
            let a: IdArg = arg(args)?;
            character_get(conn, user, a.id)
        }
        "character_create" => character_create(state, conn, user, arg(args)?),
        "character_update" => character_update(state, conn, user, arg(args)?),
        "character_delete" => character_delete(state, conn, user, arg::<IdArg>(args)?.id),
        "character_set_campaign" => character_set_campaign(state, conn, user, arg(args)?),

        "library_list" => {
            let a: LibraryArg = arg(args)?;
            library_list(conn, a.library)
        }
        "library_create" => library_create(conn, user, arg(args)?),
        "library_update" => library_update(conn, user, arg(args)?),
        "library_delete" => library_delete(conn, user, arg(args)?),

        "image_save" => image_save(conn, user, arg(args)?),
        "image_get" => image_get(conn, user, arg::<IdArg>(args)?.id),
        "image_delete" => image_delete(conn, user, arg::<IdArg>(args)?.id),

        "campaigns_list" => campaigns_list(conn, user),
        "campaign_create" => campaign_create(state, conn, user, arg(args)?),
        "campaign_join" => campaign_join(state, conn, user, arg(args)?),
        "campaign_leave" => campaign_leave(state, conn, user, arg::<IdArg>(args)?.id),
        "campaign_rename" => campaign_rename(state, conn, user, arg(args)?),
        "campaign_delete" => campaign_delete(state, conn, user, arg::<IdArg>(args)?.id),
        "campaign_new_code" => campaign_new_code(conn, user, arg::<IdArg>(args)?.id),
        "campaign_kick" => campaign_kick(state, conn, user, arg(args)?),
        "campaign_set_role" => campaign_set_role(state, conn, user, arg(args)?),

        "srd_files" => srd_files(arg(args)?),

        "party_get" => party::party(conn, user, arg::<IdArg>(args)?.id),
        "initiative_get" => party::initiative_get(conn, user, arg::<IdArg>(args)?.id),
        "initiative_roll" => {
            let a: InitiativeRoll = arg(args)?;
            party::initiative_roll(state, conn, user, a.id, a.character_id, a.value)
        }
        "initiative_set" => {
            let a: InitiativeArgs = arg(args)?;
            party::initiative_set(state, conn, user, a.id, a.tracker)
        }

        "notebook_get" => notes::get(conn, user, arg(args)?),
        "notebook_unread" => notes::unread(conn, user),
        "notebook_search" => notes::search(conn, user, arg(args)?),
        "section_create" => notes::section_create(conn, user, arg(args)?),
        "section_update" => notes::section_update(state, conn, user, arg(args)?),
        "section_delete" => notes::section_delete(state, conn, user, arg::<IdArg>(args)?.id),
        "sections_reorder" => notes::sections_reorder(conn, user, arg(args)?),
        "section_share" => notes::section_share(state, conn, user, arg(args)?),
        "page_get" => notes::page_get(conn, user, arg::<IdArg>(args)?.id),
        "page_create" => notes::page_create(state, conn, user, arg(args)?),
        "page_update" => notes::page_update(state, conn, user, arg(args)?),
        "page_delete" => notes::page_delete(state, conn, user, arg::<IdArg>(args)?.id),
        "pages_reorder" => notes::pages_reorder(state, conn, user, arg(args)?),
        "page_read" => notes::page_read(conn, user, arg::<IdArg>(args)?.id),

        "rolls_recent" => rolls_recent(conn, user, arg(args)?),
        "roll_post" => roll_post(state, conn, user, arg(args)?),

        "users_list" => {
            require_admin(user)?;
            Ok(Value::Array(query_json(
                conn,
                "SELECT json_object('id', id, 'username', username, 'isAdmin', json(CASE WHEN is_admin THEN 'true' ELSE 'false' END),
                                    'hasPin', json(CASE WHEN password_hash <> '' THEN 'true' ELSE 'false' END),
                                    'characters', (SELECT count(*) FROM characters WHERE owner_id = users.id))
                 FROM users ORDER BY username COLLATE NOCASE",
                [],
            )?))
        }
        "user_remove" => crate::admin::remove_user(state, conn, user, arg(args)?),
        "user_reset_pin" => {
            require_admin(user)?;
            let a: UserArg = arg(args)?;
            auth::reset_pin(conn, a.user_id)?;
            ok()
        }

        _ => Err(ApiError::not_found(format!("Unknown command {command}"))),
    }
}

// ---------------------------------------------------------------- helpers

pub(crate) fn query_json(conn: &Connection, sql: &str, p: impl Params) -> ApiResult<Vec<Value>> {
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map(p, |r| r.get::<_, String>(0))?;
    rows.map(|s| Ok(serde_json::from_str(&s?)?)).collect()
}

pub(crate) fn query_one(conn: &Connection, sql: &str, p: impl Params) -> ApiResult<Option<Value>> {
    let s = conn.query_row(sql, p, |r| r.get::<_, String>(0)).optional()?;
    Ok(s.map(|s| serde_json::from_str(&s)).transpose()?)
}

pub(crate) fn check_id(id: i64) -> ApiResult<()> {
    if id > 0 { Ok(()) } else { Err(ApiError::bad_request("Invalid id")) }
}

#[derive(Deserialize)]
struct IdArg {
    id: i64,
}

/// The user's role in a campaign, if they're in it.
pub(crate) fn role(conn: &Connection, user_id: i64, campaign_id: i64) -> ApiResult<Option<String>> {
    Ok(conn
        .query_row(
            "SELECT role FROM campaign_members WHERE campaign_id = ?1 AND user_id = ?2",
            params![campaign_id, user_id],
            |r| r.get(0),
        )
        .optional()?)
}

fn require_dm(conn: &Connection, user: &User, campaign_id: i64) -> ApiResult<()> {
    match role(conn, user.id, campaign_id)?.as_deref() {
        Some("dm") => Ok(()),
        Some(_) => Err(ApiError::forbidden("Only the campaign's DM can do that")),
        None => Err(ApiError::not_found("Campaign not found")),
    }
}

pub(crate) fn members(conn: &Connection, campaign_id: i64) -> ApiResult<Vec<i64>> {
    let mut stmt = conn.prepare("SELECT user_id FROM campaign_members WHERE campaign_id = ?1")?;
    let ids = stmt.query_map([campaign_id], |r| r.get(0))?.collect::<Result<_, _>>()?;
    Ok(ids)
}

/// Sends a live event to everyone in `campaign` plus `extra` users.
fn notify(state: &AppState, conn: &Connection, campaign: Option<i64>, extra: &[i64], payload: Value) -> ApiResult<()> {
    let mut users = match campaign {
        Some(c) => members(conn, c)?,
        None => Vec::new(),
    };
    users.extend_from_slice(extra);
    users.sort_unstable();
    users.dedup();
    // No one listening is fine.
    let _ = state.live.send(Arc::new(Event { users, payload: payload.to_string() }));
    Ok(())
}

/// Tells these users to refetch their campaigns and character list.
fn refresh(state: &AppState, conn: &Connection, campaign: Option<i64>, extra: &[i64]) -> ApiResult<()> {
    notify(state, conn, campaign, extra, json!({ "type": "refresh" }))
}

// ---------------------------------------------------------------- auth

#[derive(Deserialize)]
struct StatusArgs {
    password: Option<String>,
}

#[derive(Deserialize)]
struct LoginArgs {
    username: String,
    #[serde(default)]
    pin: String,
    password: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InitiativeRoll {
    id: i64,
    character_id: i64,
    value: i64,
}

#[derive(Deserialize)]
struct InitiativeArgs {
    id: i64,
    #[serde(default)]
    tracker: Value,
}

#[derive(Deserialize)]
struct SetPinArgs {
    #[serde(default)]
    current: String,
    pin: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UserArg {
    user_id: i64,
}

fn require_admin(user: &User) -> ApiResult<()> {
    if user.is_admin {
        Ok(())
    } else {
        Err(ApiError::forbidden("Only the admin can do that"))
    }
}

/// No server password set, or the right one given. Compares digests, so the time taken
/// doesn't reveal how much of a guess was right.
fn password_ok(state: &AppState, given: Option<&str>) -> bool {
    use sha2::{Digest, Sha256};
    match &state.password {
        None => true,
        Some(p) => given.is_some_and(|g| Sha256::digest(g.as_bytes()) == Sha256::digest(p.as_bytes())),
    }
}

/// Name and PIN plus, if the server has one, the table's shared password (see auth.rs).
fn login(state: &AppState, a: LoginArgs) -> ApiResult<Value> {
    if !password_ok(state, a.password.as_deref()) {
        state.throttle.penalty();
        return Err(ApiError::new(401, "Wrong table password"));
    }
    state.throttle.check(&a.username)?;
    // The database lock is released before any penalty, so a wrong guess doesn't hold up the table.
    let result = auth::login(&mut state.conn(), &a.username, &a.pin);
    match result {
        Ok((user, token)) => {
            state.throttle.clear(&a.username);
            Ok(json!({ "token": token, "user": user }))
        }
        Err(e) if e.status == 401 => {
            state.throttle.missed(&a.username);
            state.throttle.penalty();
            Err(e)
        }
        Err(e) => Err(e),
    }
}

// ---------------------------------------------------------------- SRD

#[derive(Deserialize)]
struct SrdArgs {
    ruleset: String,
    names: Vec<String>,
}

/// The raw SRD files the web client needs (the exe reads its own copy).
fn srd_files(a: SrdArgs) -> ApiResult<Value> {
    let mut out = serde_json::Map::new();
    for name in a.names {
        let text = crate::srd::srd_text(&a.ruleset, &name)
            .ok_or_else(|| ApiError::not_found(format!("No SRD file {} {name}", a.ruleset)))?;
        out.insert(name, Value::String(text.to_string()));
    }
    Ok(Value::Object(out))
}

// ---------------------------------------------------------------- characters

/// Viewer-specific fields: who owns it, its campaign, and whether this user may edit it.
const CHARACTER_META: &str = "'ownerId', c.owner_id, 'ownerName', u.username, 'campaignId', c.campaign_id, \
     'campaignName', k.name, \
     'canEdit', json(CASE WHEN c.owner_id = ?1 OR m.role = 'dm' THEN 'true' ELSE 'false' END), \
     'isOwner', json(CASE WHEN c.owner_id = ?1 THEN 'true' ELSE 'false' END)";

/// Visible = yours, or in a campaign you're in.
const CHARACTER_FROM: &str = "FROM characters c
     LEFT JOIN users u ON u.id = c.owner_id
     LEFT JOIN campaigns k ON k.id = c.campaign_id
     LEFT JOIN campaign_members m ON m.campaign_id = c.campaign_id AND m.user_id = ?1
     WHERE (c.owner_id = ?1 OR m.user_id IS NOT NULL)";

fn characters_list(conn: &Connection, user: &User) -> ApiResult<Value> {
    let sql = format!(
        "SELECT json_object('id', c.id, 'name', c.name, 'race', c.race, 'className', c.class_name, \
           'level', c.level, 'updatedAt', c.updated_at, 'portraitId', json_extract(c.data, '$.portraitId'), \
           {CHARACTER_META}) {CHARACTER_FROM}
         ORDER BY c.updated_at DESC"
    );
    Ok(Value::Array(query_json(conn, &sql, [user.id])?))
}

fn character_record(conn: &Connection, user_id: i64, id: i64) -> ApiResult<Option<Value>> {
    let sql = format!(
        "SELECT json_object('id', c.id, 'data', json(c.data), 'version', c.version, \
           'createdAt', c.created_at, 'updatedAt', c.updated_at, {CHARACTER_META}) {CHARACTER_FROM} AND c.id = ?2"
    );
    query_one(conn, &sql, params![user_id, id])
}

fn character_get(conn: &Connection, user: &User, id: i64) -> ApiResult<Value> {
    check_id(id)?;
    // Characters you can't see are "not found", so ids don't reveal anything.
    character_record(conn, user.id, id)?.ok_or_else(|| ApiError::not_found("Character not found"))
}

struct Access {
    owner: Option<i64>,
    campaign: Option<i64>,
    can_edit: bool,
}

fn access(conn: &Connection, user: &User, id: i64) -> ApiResult<Access> {
    let record = character_get(conn, user, id)?;
    Ok(Access {
        owner: record["ownerId"].as_i64(),
        campaign: record["campaignId"].as_i64(),
        can_edit: record["canEdit"] == true,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateArgs {
    data: Value,
    campaign_id: Option<i64>,
}

fn character_create(state: &AppState, conn: &Connection, user: &User, a: CreateArgs) -> ApiResult<Value> {
    if !a.data.is_object() {
        return Err(ApiError::bad_request("Body must be a character object"));
    }
    if let Some(c) = a.campaign_id {
        role(conn, user.id, c)?.ok_or_else(|| ApiError::not_found("Campaign not found"))?;
    }
    check_new_images(conn, user, &[], &character_images(&a.data))?;
    let id: i64 = conn.query_row(
        "INSERT INTO characters (data, owner_id, campaign_id) VALUES (?1, ?2, ?3) RETURNING id",
        params![a.data.to_string(), user.id, a.campaign_id],
        |r| r.get(0),
    )?;
    if a.campaign_id.is_some() {
        refresh(state, conn, a.campaign_id, &[])?;
    }
    character_get(conn, user, id)
}

#[derive(Deserialize)]
struct UpdateArgs {
    id: i64,
    data: Value,
    /// The version the edit was based on. Stale → 409 instead of overwriting someone's save.
    /// Leave it out to overwrite on purpose ("keep mine").
    version: Option<i64>,
}

fn character_update(state: &AppState, conn: &Connection, user: &User, a: UpdateArgs) -> ApiResult<Value> {
    check_id(a.id)?;
    if !a.data.get("name").is_some_and(Value::is_string) {
        return Err(ApiError::bad_request("Body must be a character object with a name"));
    }
    let acc = access(conn, user, a.id)?;
    if !acc.can_edit {
        return Err(ApiError::forbidden("You can look at this character but not change it"));
    }
    let old: Option<String> = conn.query_row("SELECT data FROM characters WHERE id = ?1", [a.id], |r| r.get(0)).optional()?;
    let old = old.and_then(|d| serde_json::from_str::<Value>(&d).ok()).unwrap_or(Value::Null);
    check_new_images(conn, user, &character_images(&old), &character_images(&a.data))?;
    let changed = conn.execute(
        "UPDATE characters SET data = ?1, version = version + 1, updated_at = datetime('now')
         WHERE id = ?2 AND (?3 IS NULL OR version = ?3)",
        params![a.data.to_string(), a.id, a.version],
    )?;
    let record = character_get(conn, user, a.id)?;
    if changed == 0 {
        return Err(ApiError {
            current: Some(record),
            ..ApiError::new(409, "Someone else saved this character while you were editing")
        });
    }
    let extra: Vec<i64> = acc.owner.into_iter().collect();
    notify(
        state,
        conn,
        acc.campaign,
        &extra,
        json!({ "type": "character", "id": a.id, "version": record["version"], "by": user.id }),
    )?;
    Ok(record)
}

fn character_delete(state: &AppState, conn: &Connection, user: &User, id: i64) -> ApiResult<Value> {
    let acc = access(conn, user, id)?;
    if acc.owner != Some(user.id) {
        return Err(ApiError::forbidden("Only the character's owner can delete it"));
    }
    notes::delete_images_of(conn, "character_id", id)?;
    conn.execute("DELETE FROM characters WHERE id = ?1", [id])?;
    refresh(state, conn, acc.campaign, &[])?;
    ok()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetCampaignArgs {
    id: i64,
    campaign_id: Option<i64>,
}

/// The owner moves a character into one of their campaigns (or out of all of them);
/// a DM can take a character out of their campaign.
fn character_set_campaign(state: &AppState, conn: &Connection, user: &User, a: SetCampaignArgs) -> ApiResult<Value> {
    let acc = access(conn, user, a.id)?;
    let is_owner = acc.owner == Some(user.id);
    match a.campaign_id {
        Some(c) => {
            if !is_owner {
                return Err(ApiError::forbidden("Only the character's owner can move it into a campaign"));
            }
            role(conn, user.id, c)?.ok_or_else(|| ApiError::not_found("Campaign not found"))?;
        }
        None if !is_owner => {
            if let Some(c) = acc.campaign {
                require_dm(conn, user, c)?;
            }
        }
        None => {}
    }
    conn.execute("UPDATE characters SET campaign_id = ?1 WHERE id = ?2", params![a.campaign_id, a.id])?;
    let extra: Vec<i64> = acc.owner.into_iter().collect();
    refresh(state, conn, acc.campaign, &extra)?;
    refresh(state, conn, a.campaign_id, &[])?;
    // A DM who removed it can't see it any more, so return the summary-free result.
    Ok(character_record(conn, user.id, a.id)?.unwrap_or(Value::Null))
}

// ---------------------------------------------------------------- JSON libraries

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Library {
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
        ApiError::not_found(format!("{noun} not found"))
    }
}

const LIBRARY_JSON: &str = "json_object('id', id, 'name', name, 'data', json(data), 'updatedAt', updated_at)";

/// The admin and anyone who DMs a campaign curate the shared libraries.
fn can_curate(conn: &Connection, user: &User) -> ApiResult<bool> {
    if user.is_admin {
        return Ok(true);
    }
    Ok(conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM campaign_members WHERE user_id = ?1 AND role = 'dm')",
        [user.id],
        |r| r.get(0),
    )?)
}

pub(crate) fn require_curator(conn: &Connection, user: &User) -> ApiResult<()> {
    if can_curate(conn, user)? {
        Ok(())
    } else {
        Err(ApiError::forbidden("Only DMs can change the shared classes, spells and class info"))
    }
}

#[derive(Deserialize)]
struct LibraryArg {
    library: Library,
}

#[derive(Deserialize)]
struct LibraryWrite {
    library: Library,
    id: Option<i64>,
    data: Option<Value>,
}

fn library_list(conn: &Connection, lib: Library) -> ApiResult<Value> {
    let sql = format!("SELECT {LIBRARY_JSON} FROM {} ORDER BY name COLLATE NOCASE", lib.table());
    Ok(Value::Array(query_json(conn, &sql, [])?))
}

fn object(data: Option<Value>) -> ApiResult<Value> {
    data.filter(Value::is_object).ok_or_else(|| ApiError::new(422, "Expected a JSON object"))
}

/// Pictures a Class info document shows.
fn page_ids(data: &Value) -> Vec<i64> {
    data.get("pages").and_then(Value::as_array).map(|p| p.iter().filter_map(Value::as_i64).collect()).unwrap_or_default()
}

fn library_create(conn: &Connection, user: &User, a: LibraryWrite) -> ApiResult<Value> {
    require_curator(conn, user)?;
    let data = object(a.data)?;
    if matches!(a.library, Library::ClassInfo) {
        check_new_images(conn, user, &[], &page_ids(&data))?;
    }
    let sql = format!("INSERT INTO {} (data) VALUES (?1) RETURNING {LIBRARY_JSON}", a.library.table());
    query_one(conn, &sql, [data.to_string()])?.ok_or_else(|| ApiError::new(500, "Insert returned nothing"))
}

fn library_update(conn: &Connection, user: &User, a: LibraryWrite) -> ApiResult<Value> {
    require_curator(conn, user)?;
    let id = a.id.ok_or_else(|| ApiError::bad_request("Missing id"))?;
    check_id(id)?;
    let data = object(a.data)?;
    if matches!(a.library, Library::ClassInfo) {
        let old: Option<String> = conn.query_row("SELECT data FROM class_info WHERE id = ?1", [id], |r| r.get(0)).optional()?;
        let old = old.and_then(|d| serde_json::from_str::<Value>(&d).ok()).unwrap_or(Value::Null);
        check_new_images(conn, user, &page_ids(&old), &page_ids(&data))?;
    }
    let sql = format!(
        "UPDATE {} SET data = ?1, updated_at = datetime('now') WHERE id = ?2 RETURNING {LIBRARY_JSON}",
        a.library.table()
    );
    query_one(conn, &sql, params![data.to_string(), id])?.ok_or_else(|| a.library.not_found())
}

fn library_delete(conn: &Connection, user: &User, a: LibraryWrite) -> ApiResult<Value> {
    require_curator(conn, user)?;
    let id = a.id.ok_or_else(|| ApiError::bad_request("Missing id"))?;
    check_id(id)?;
    let sql = format!("DELETE FROM {} WHERE id = ?1", a.library.table());
    match conn.execute(&sql, [id])? {
        0 => Err(a.library.not_found()),
        _ => ok(),
    }
}

// ---------------------------------------------------------------- images

const MAX_IMAGE_BYTES: usize = 25 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImageArgs {
    data_url: String,
}

fn image_save(conn: &Connection, user: &User, a: ImageArgs) -> ApiResult<Value> {
    if !a.data_url.starts_with("data:image/") {
        return Err(ApiError::new(422, "That isn't an image"));
    }
    if a.data_url.len() > MAX_IMAGE_BYTES {
        return Err(ApiError::new(422, "That image is too large"));
    }
    let id: i64 = conn.query_row(
        "INSERT INTO images (data_url, owner_id) VALUES (?1, ?2) RETURNING id",
        params![a.data_url, user.id],
        |r| r.get(0),
    )?;
    Ok(json!(id))
}

/// The pictures a character document shows: its portrait and its companions' pictures.
fn character_images(data: &Value) -> Vec<i64> {
    let mut ids: Vec<i64> = data.get("portraitId").and_then(Value::as_i64).into_iter().collect();
    if let Some(pets) = data.get("companions").and_then(Value::as_array) {
        ids.extend(pets.iter().filter_map(|p| p.get("imageId").and_then(Value::as_i64)));
    }
    ids
}

/// A document may only start showing pictures its writer uploaded (or built-in ones). Pictures it
/// already showed are fine (e.g. a DM saving a player's sheet that has the player's portrait).
fn check_new_images(conn: &Connection, user: &User, before: &[i64], after: &[i64]) -> ApiResult<()> {
    for &id in after.iter().filter(|id| !before.contains(id)) {
        let owner: Option<Option<i64>> = conn.query_row("SELECT owner_id FROM images WHERE id = ?1", [id], |r| r.get(0)).optional()?;
        match owner {
            Some(o) if o.is_none() || o == Some(user.id) => {}
            Some(_) => return Err(ApiError::new(422, "That picture isn't yours to use")),
            None => {} // a missing picture shows nothing
        }
    }
    Ok(())
}

/// Only if you may see it: yours, built in, or used by a character / Class info / note you can see.
/// No exception for the admin: private notes stay private from everyone.
fn image_get(conn: &Connection, user: &User, id: i64) -> ApiResult<Value> {
    check_id(id)?;
    let sql = format!(
        "SELECT i.data_url FROM images i WHERE i.id = ?2 AND (
            i.owner_id IS NULL OR i.owner_id = ?1
            OR EXISTS (SELECT 1 FROM class_info k, json_each(k.data, '$.pages') p WHERE p.value = i.id)
            OR EXISTS (SELECT 1 FROM characters c
                WHERE (c.owner_id = ?1 OR c.campaign_id IN (SELECT campaign_id FROM campaign_members WHERE user_id = ?1))
                  AND (json_extract(c.data, '$.portraitId') = i.id
                       OR EXISTS (SELECT 1 FROM json_each(c.data, '$.companions') p WHERE json_extract(p.value, '$.imageId') = i.id)))
            OR EXISTS (SELECT 1 FROM note_pages pg JOIN note_sections s ON s.id = pg.section_id, json_each(pg.images) p
                       WHERE p.value = i.id AND {}))",
        notes::section_visible_sql()
    );
    let url: String = conn
        .query_row(&sql, params![user.id, id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| ApiError::not_found("Image not found"))?;
    Ok(json!(url))
}

/// Deleting an image that's already gone is fine.
fn image_delete(conn: &Connection, user: &User, id: i64) -> ApiResult<Value> {
    check_id(id)?;
    let owner: Option<Option<i64>> =
        conn.query_row("SELECT owner_id FROM images WHERE id = ?1", [id], |r| r.get(0)).optional()?;
    let Some(owner) = owner else { return ok() };
    let allowed = user.is_admin || owner == Some(user.id) || (owner.is_none() && can_curate(conn, user)?);
    if !allowed {
        return Err(ApiError::forbidden("That picture belongs to someone else"));
    }
    conn.execute("DELETE FROM images WHERE id = ?1", [id])?;
    ok()
}

// ---------------------------------------------------------------- campaigns

/// Invite codes: 8 characters without look-alikes (no 0/O, 1/I/L).
const CODE_ALPHABET: &[u8] = b"ABCDEFGHJKMNPQRSTUVWXYZ23456789";

fn new_code() -> String {
    let mut rng = rand::thread_rng();
    (0..8).map(|_| CODE_ALPHABET[rng.gen_range(0..CODE_ALPHABET.len())] as char).collect()
}

fn normalize_code(code: &str) -> String {
    code.chars().filter(|c| c.is_ascii_alphanumeric()).collect::<String>().to_uppercase()
}

fn campaign_name(name: &str) -> ApiResult<String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 80 {
        return Err(ApiError::new(422, "Campaign names are 1–80 characters"));
    }
    Ok(name.to_string())
}

fn campaigns_list(conn: &Connection, user: &User) -> ApiResult<Value> {
    let sql = "SELECT json_object('id', k.id, 'name', k.name, 'role', m.role, \
         'inviteCode', CASE WHEN m.role = 'dm' THEN k.invite_code END, \
         'members', json((SELECT json_group_array(json(x)) FROM \
           (SELECT json_object('userId', u.id, 'username', u.username, 'role', mm.role) AS x \
            FROM campaign_members mm JOIN users u ON u.id = mm.user_id \
            WHERE mm.campaign_id = k.id ORDER BY mm.role, u.username COLLATE NOCASE)))) \
       FROM campaigns k JOIN campaign_members m ON m.campaign_id = k.id AND m.user_id = ?1 \
       ORDER BY k.name COLLATE NOCASE";
    Ok(Value::Array(query_json(conn, sql, [user.id])?))
}

fn campaign_for(conn: &Connection, user: &User, id: i64) -> ApiResult<Value> {
    campaigns_list(conn, user)?
        .as_array()
        .and_then(|list| list.iter().find(|c| c["id"] == id).cloned())
        .ok_or_else(|| ApiError::not_found("Campaign not found"))
}

#[derive(Deserialize)]
struct NameArgs {
    #[serde(default)]
    id: i64,
    name: String,
}

fn campaign_create(state: &AppState, conn: &Connection, user: &User, a: NameArgs) -> ApiResult<Value> {
    let name = campaign_name(&a.name)?;
    let tx = conn.unchecked_transaction()?;
    let id: i64 = tx.query_row(
        "INSERT INTO campaigns (name, invite_code) VALUES (?1, ?2) RETURNING id",
        params![name, new_code()],
        |r| r.get(0),
    )?;
    tx.execute("INSERT INTO campaign_members (campaign_id, user_id, role) VALUES (?1, ?2, 'dm')", params![id, user.id])?;
    tx.commit()?;
    refresh(state, conn, None, &[user.id])?;
    campaign_for(conn, user, id)
}

#[derive(Deserialize)]
struct CodeArgs {
    code: String,
}

fn campaign_join(state: &AppState, conn: &Connection, user: &User, a: CodeArgs) -> ApiResult<Value> {
    let id: i64 = conn
        .query_row("SELECT id FROM campaigns WHERE invite_code = ?1", [normalize_code(&a.code)], |r| r.get(0))
        .optional()?
        .ok_or_else(|| ApiError::new(422, "That invite code doesn't match any campaign"))?;
    conn.execute(
        "INSERT INTO campaign_members (campaign_id, user_id, role) VALUES (?1, ?2, 'player')
         ON CONFLICT DO NOTHING",
        params![id, user.id],
    )?;
    refresh(state, conn, Some(id), &[])?;
    campaign_for(conn, user, id)
}

fn dm_count(conn: &Connection, campaign_id: i64) -> ApiResult<i64> {
    Ok(conn.query_row(
        "SELECT count(*) FROM campaign_members WHERE campaign_id = ?1 AND role = 'dm'",
        [campaign_id],
        |r| r.get(0),
    )?)
}

/// Takes a member out: their characters leave the campaign with them.
fn remove_member(conn: &Connection, campaign_id: i64, user_id: i64) -> ApiResult<()> {
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "UPDATE characters SET campaign_id = NULL WHERE campaign_id = ?1 AND owner_id = ?2",
        params![campaign_id, user_id],
    )?;
    tx.execute("DELETE FROM campaign_members WHERE campaign_id = ?1 AND user_id = ?2", params![campaign_id, user_id])?;
    tx.commit()?;
    Ok(())
}

fn campaign_leave(state: &AppState, conn: &Connection, user: &User, id: i64) -> ApiResult<Value> {
    let my_role = role(conn, user.id, id)?.ok_or_else(|| ApiError::not_found("Campaign not found"))?;
    let everyone = members(conn, id)?;
    if everyone.len() == 1 {
        // Last one out: the campaign goes too.
        conn.execute("DELETE FROM campaigns WHERE id = ?1", [id])?;
    } else {
        if my_role == "dm" && dm_count(conn, id)? == 1 {
            return Err(ApiError::new(422, "You're the only DM. Make someone else DM first, or delete the campaign."));
        }
        remove_member(conn, id, user.id)?;
    }
    refresh(state, conn, None, &everyone)?;
    ok()
}

fn campaign_rename(state: &AppState, conn: &Connection, user: &User, a: NameArgs) -> ApiResult<Value> {
    require_dm(conn, user, a.id)?;
    conn.execute("UPDATE campaigns SET name = ?1 WHERE id = ?2", params![campaign_name(&a.name)?, a.id])?;
    refresh(state, conn, Some(a.id), &[])?;
    campaign_for(conn, user, a.id)
}

fn campaign_delete(state: &AppState, conn: &Connection, user: &User, id: i64) -> ApiResult<Value> {
    require_dm(conn, user, id)?;
    let everyone = members(conn, id)?;
    // Characters stay with their owners (campaign_id is set to NULL by the foreign key); the
    // campaign's notes go, with their pictures.
    notes::delete_images_of(conn, "campaign_id", id)?;
    conn.execute("DELETE FROM campaigns WHERE id = ?1", [id])?;
    refresh(state, conn, None, &everyone)?;
    ok()
}

fn campaign_new_code(conn: &Connection, user: &User, id: i64) -> ApiResult<Value> {
    require_dm(conn, user, id)?;
    conn.execute("UPDATE campaigns SET invite_code = ?1 WHERE id = ?2", params![new_code(), id])?;
    campaign_for(conn, user, id)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MemberArgs {
    id: i64,
    user_id: i64,
    #[serde(default)]
    role: Option<String>,
}

fn campaign_kick(state: &AppState, conn: &Connection, user: &User, a: MemberArgs) -> ApiResult<Value> {
    require_dm(conn, user, a.id)?;
    if a.user_id == user.id {
        return Err(ApiError::bad_request("Use Leave to take yourself out"));
    }
    role(conn, a.user_id, a.id)?.ok_or_else(|| ApiError::not_found("They aren't in this campaign"))?;
    let everyone = members(conn, a.id)?;
    remove_member(conn, a.id, a.user_id)?;
    refresh(state, conn, None, &everyone)?;
    campaign_for(conn, user, a.id)
}

fn campaign_set_role(state: &AppState, conn: &Connection, user: &User, a: MemberArgs) -> ApiResult<Value> {
    require_dm(conn, user, a.id)?;
    let new_role = match a.role.as_deref() {
        Some(r @ ("dm" | "player")) => r,
        _ => return Err(ApiError::bad_request("Role must be dm or player")),
    };
    let current = role(conn, a.user_id, a.id)?.ok_or_else(|| ApiError::not_found("They aren't in this campaign"))?;
    if current == "dm" && new_role == "player" && dm_count(conn, a.id)? == 1 {
        return Err(ApiError::new(422, "A campaign needs at least one DM"));
    }
    conn.execute(
        "UPDATE campaign_members SET role = ?1 WHERE campaign_id = ?2 AND user_id = ?3",
        params![new_role, a.id, a.user_id],
    )?;
    refresh(state, conn, Some(a.id), &[])?;
    campaign_for(conn, user, a.id)
}

// ---------------------------------------------------------------- shared rolls

const ROLL_JSON: &str = "json_object('id', r.id, 'campaignId', r.campaign_id, 'userId', r.user_id, \
     'username', u.username, 'characterId', r.character_id, 'characterName', c.name, \
     'entry', json(r.entry), 'createdAt', r.created_at)";
const ROLL_FROM: &str = "FROM rolls r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN characters c ON c.id = r.character_id";
const RECENT_ROLLS: i64 = 50;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecentArgs {
    campaign_id: i64,
}

/// Newest first.
fn rolls_recent(conn: &Connection, user: &User, a: RecentArgs) -> ApiResult<Value> {
    role(conn, user.id, a.campaign_id)?.ok_or_else(|| ApiError::not_found("Campaign not found"))?;
    let sql = format!("SELECT {ROLL_JSON} {ROLL_FROM} WHERE r.campaign_id = ?1 ORDER BY r.id DESC LIMIT {RECENT_ROLLS}");
    Ok(Value::Array(query_json(conn, &sql, [a.campaign_id])?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RollArgs {
    character_id: i64,
    entry: Value,
}

/// Shares a roll made on a character's sheet with its campaign. Characters outside a
/// campaign keep their rolls to themselves (returns null).
fn roll_post(state: &AppState, conn: &Connection, user: &User, a: RollArgs) -> ApiResult<Value> {
    let acc = access(conn, user, a.character_id)?;
    if !acc.can_edit {
        return Err(ApiError::forbidden("You can only roll for characters you play or DM"));
    }
    let Some(campaign) = acc.campaign else { return ok() };
    let entry = a.entry.to_string();
    if !a.entry.is_object() || entry.len() > 16 * 1024 {
        return Err(ApiError::new(422, "That roll can't be shared"));
    }
    let id: i64 = conn.query_row(
        "INSERT INTO rolls (campaign_id, user_id, character_id, entry) VALUES (?1, ?2, ?3, ?4) RETURNING id",
        params![campaign, user.id, a.character_id, entry],
        |r| r.get(0),
    )?;
    // Keep the log from growing forever.
    conn.execute(
        &format!(
            "DELETE FROM rolls WHERE campaign_id = ?1 AND id NOT IN
               (SELECT id FROM rolls WHERE campaign_id = ?1 ORDER BY id DESC LIMIT {})",
            RECENT_ROLLS * 4
        ),
        [campaign],
    )?;
    let roll = query_one(conn, &format!("SELECT {ROLL_JSON} {ROLL_FROM} WHERE r.id = ?1"), [id])?.unwrap_or(Value::Null);
    notify(state, conn, Some(campaign), &[], json!({ "type": "roll", "roll": roll }))?;
    Ok(roll)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;

    fn state() -> AppState {
        let mut s = AppState::new(db::open(std::path::Path::new(":memory:")).unwrap());
        s.throttle.delay = std::time::Duration::ZERO;
        s
    }

    fn call(s: &AppState, token: &str, command: &str, args: Value) -> ApiResult<Value> {
        dispatch(s, command, Some(token), args)
    }

    /// Logs in as a player (creating them); returns their token.
    fn player(s: &AppState, name: &str) -> String {
        let r = dispatch(s, "auth_login", None, json!({ "username": name, "pin": "1234" })).unwrap();
        r["token"].as_str().unwrap().to_string()
    }

    /// A new player who joins the campaign with this invite code.
    fn join(s: &AppState, name: &str, code: Option<&str>) -> String {
        let t = player(s, name);
        if let Some(code) = code {
            call(s, &t, "campaign_join", json!({ "code": code })).unwrap();
        }
        t
    }

    fn status(r: ApiResult<Value>) -> u16 {
        r.unwrap_err().status
    }

    #[test]
    fn first_user_is_admin_and_owns_old_characters() {
        let s = state();
        s.conn().execute("INSERT INTO characters (data) VALUES ('{\"name\":\"Old\"}')", []).unwrap();
        let status_before = dispatch(&s, "auth_status", None, json!({})).unwrap();
        assert_eq!(status_before["needsSetup"], true);
        assert_eq!(status_before["players"], json!([]));
        let dm = join(&s, "Domen", None);
        let me = call(&s, &dm, "auth_me", json!({})).unwrap();
        assert_eq!(me["isAdmin"], true);
        let list = call(&s, &dm, "characters_list", json!({})).unwrap();
        assert_eq!(list[0]["name"], "Old");
        assert_eq!(list[0]["canEdit"], true);
        // Later players aren't admin, and see none of the admin's characters.
        let eve = player(&s, "Eve");
        assert_eq!(call(&s, &eve, "auth_me", json!({})).unwrap()["isAdmin"], false);
        assert_eq!(call(&s, &eve, "characters_list", json!({})).unwrap().as_array().unwrap().len(), 0);
    }

    #[test]
    fn campaign_permissions() {
        let s = state();
        let dm = join(&s, "Domen", None);
        let camp = call(&s, &dm, "campaign_create", json!({ "name": "Curse of Strahd" })).unwrap();
        let cid = camp["id"].as_i64().unwrap();
        let code = camp["inviteCode"].as_str().unwrap().to_lowercase(); // codes are case-insensitive
        let ana = join(&s, "Ana", Some(&code));
        let bo = join(&s, "Bo", Some(&code));
        let outsider_camp = call(&s, &dm, "campaign_create", json!({ "name": "Other" })).unwrap();
        let cy = join(&s, "Cy", outsider_camp["inviteCode"].as_str());

        // Players don't see the invite code.
        let ana_camps = call(&s, &ana, "campaigns_list", json!({})).unwrap();
        assert_eq!(ana_camps[0]["role"], "player");
        assert!(ana_camps[0]["inviteCode"].is_null());
        assert_eq!(ana_camps[0]["members"].as_array().unwrap().len(), 3);

        let ch = call(&s, &ana, "character_create", json!({ "data": { "name": "Vex" }, "campaignId": cid })).unwrap();
        let id = ch["id"].as_i64().unwrap();
        let v = ch["version"].as_i64().unwrap();

        // DM edits; fellow player sees read-only; outsider sees nothing.
        let saved = call(&s, &dm, "character_update", json!({ "id": id, "data": { "name": "Vex!" }, "version": v })).unwrap();
        assert_eq!(saved["canEdit"], true);
        assert_eq!(saved["isOwner"], false);
        let seen = call(&s, &bo, "character_get", json!({ "id": id })).unwrap();
        assert_eq!(seen["canEdit"], false);
        assert_eq!(status(call(&s, &bo, "character_update", json!({ "id": id, "data": { "name": "x" } }))), 403);
        assert_eq!(status(call(&s, &cy, "character_get", json!({ "id": id }))), 404);
        assert_eq!(call(&s, &cy, "characters_list", json!({})).unwrap().as_array().unwrap().len(), 0);

        // A save based on an old version is refused, with the current one attached.
        let stale = call(&s, &ana, "character_update", json!({ "id": id, "data": { "name": "Vex?" }, "version": v }));
        let e = stale.unwrap_err();
        assert_eq!(e.status, 409);
        assert_eq!(e.current.unwrap()["data"]["name"], "Vex!");

        // Only the owner deletes; only DMs curate libraries.
        assert_eq!(status(call(&s, &dm, "character_delete", json!({ "id": id }))), 403);
        assert_eq!(
            status(call(&s, &ana, "library_create", json!({ "library": "custom_classes", "data": { "name": "X" } }))),
            403
        );
        call(&s, &dm, "library_create", json!({ "library": "custom_classes", "data": { "name": "X" } })).unwrap();

        // Kicked: Ana's character leaves the campaign with her, so Bo can't see it any more.
        let ana_id = call(&s, &ana, "auth_me", json!({})).unwrap()["id"].clone();
        call(&s, &dm, "campaign_kick", json!({ "id": cid, "userId": ana_id })).unwrap();
        assert_eq!(status(call(&s, &bo, "character_get", json!({ "id": id }))), 404);
        assert_eq!(call(&s, &ana, "character_get", json!({ "id": id })).unwrap()["campaignId"], Value::Null);

        // The last DM can't step down or leave while others are there.
        let dm_id = call(&s, &dm, "auth_me", json!({})).unwrap()["id"].clone();
        assert_eq!(status(call(&s, &dm, "campaign_set_role", json!({ "id": cid, "userId": dm_id, "role": "player" }))), 422);
        assert_eq!(status(call(&s, &dm, "campaign_leave", json!({ "id": cid }))), 422);
    }

    #[test]
    fn rolls_are_shared_with_the_campaign_only() {
        let s = state();
        let dm = join(&s, "Domen", None);
        let camp = call(&s, &dm, "campaign_create", json!({ "name": "Table" })).unwrap();
        let cid = camp["id"].as_i64().unwrap();
        let ana = join(&s, "Ana", camp["inviteCode"].as_str());
        let mut rx = s.live.subscribe();

        let ch = call(&s, &ana, "character_create", json!({ "data": { "name": "Vex" }, "campaignId": cid })).unwrap();
        let _ = rx.try_recv(); // the refresh from creating it
        let roll = call(&s, &ana, "roll_post", json!({ "characterId": ch["id"], "entry": { "label": "Stealth" } })).unwrap();
        assert_eq!(roll["username"], "Ana");
        assert_eq!(roll["characterName"], "Vex");
        let event = rx.try_recv().unwrap();
        assert_eq!(event.users.len(), 2);
        assert!(event.payload.contains("Stealth"));
        let recent = call(&s, &dm, "rolls_recent", json!({ "campaignId": cid })).unwrap();
        assert_eq!(recent[0]["entry"]["label"], "Stealth");

        // A character outside any campaign doesn't share.
        let solo = call(&s, &ana, "character_create", json!({ "data": { "name": "Solo" } })).unwrap();
        assert!(call(&s, &ana, "roll_post", json!({ "characterId": solo["id"], "entry": {} })).unwrap().is_null());
    }

    #[test]
    fn table_password() {
        let mut s = state();
        s.password = Some("dragons".into());
        let st = dispatch(&s, "auth_status", None, json!({})).unwrap();
        assert_eq!(st["passwordRequired"], true);
        assert_eq!(st["unlocked"], false);
        assert_eq!(status(dispatch(&s, "auth_login", None, json!({ "username": "Ana" }))), 401);
        assert_eq!(status(dispatch(&s, "auth_login", None, json!({ "username": "Ana", "password": "nope" }))), 401);
        let r = dispatch(&s, "auth_login", None, json!({ "username": "Ana", "pin": "1234", "password": "dragons" })).unwrap();
        assert!(r["token"].is_string());
        let st = dispatch(&s, "auth_status", None, json!({ "password": "dragons" })).unwrap();
        assert_eq!(st["players"], json!([{ "name": "Ana", "hasPin": true }]));
        // Names stay hidden without it.
        assert_eq!(dispatch(&s, "auth_status", None, json!({})).unwrap()["players"], json!([]));
    }

    #[test]
    fn logins_and_sessions() {
        let s = state();
        let token = player(&s, "Domen");
        call(&s, &token, "characters_list", json!({})).unwrap();
        assert_eq!(status(dispatch(&s, "characters_list", None, json!({}))), 401);
        assert_eq!(status(dispatch(&s, "auth_login", None, json!({ "username": "x" }))), 422);
        // Same name from another computer: the same player.
        let again = player(&s, "DOMEN");
        // ...but only with the right PIN.
        assert_eq!(status(dispatch(&s, "auth_login", None, json!({ "username": "Domen", "pin": "9999" }))), 401);
        assert_eq!(call(&s, &again, "auth_me", json!({})).unwrap()["username"], "Domen");
        call(&s, &token, "auth_logout", json!({})).unwrap();
        assert_eq!(status(call(&s, &token, "auth_me", json!({}))), 401);
        call(&s, &again, "auth_me", json!({})).unwrap();
    }

    const PNG: &str = "data:image/png;base64,AAAA";

    fn picture(s: &AppState, t: &str) -> i64 {
        call(s, t, "image_save", json!({ "dataUrl": PNG })).unwrap().as_i64().unwrap()
    }

    fn doc_with(text: &str, images: &[i64]) -> Value {
        let mut content = vec![json!({ "type": "paragraph", "content": [{ "type": "text", "text": text }] })];
        content.extend(images.iter().map(|id| json!({ "type": "noteImage", "attrs": { "id": id } })));
        json!({ "type": "doc", "content": content })
    }

    #[test]
    fn notebooks_are_private_until_a_section_is_shared() {
        let s = state();
        let dm = join(&s, "Domen", None);
        let camp = call(&s, &dm, "campaign_create", json!({ "name": "Table" })).unwrap();
        let cid = camp["id"].as_i64().unwrap();
        let code = camp["inviteCode"].as_str().unwrap().to_string();
        let ana = join(&s, "Ana", Some(&code));
        let bo = join(&s, "Bo", Some(&code));
        let id_of = |t: &str| call(&s, t, "auth_me", json!({})).unwrap()["id"].as_i64().unwrap();
        let dm_id = id_of(&dm);
        let vex = call(&s, &ana, "character_create", json!({ "data": { "name": "Vex" }, "campaignId": cid })).unwrap();
        let vex_id = vex["id"].as_i64().unwrap();
        let scope = json!({ "characterId": vex_id });

        // Ana's "Maps" section with a page holding a picture: nobody else sees any of it.
        let maps = call(&s, &ana, "section_create", json!({ "characterId": vex_id, "name": "Maps", "color": "teal" })).unwrap();
        let sid = maps["id"].as_i64().unwrap();
        assert_eq!(maps["color"], "teal");
        let pic = picture(&s, &ana);
        let page = call(&s, &ana, "page_create", json!({ "sectionId": sid, "title": "Crypt", "content": doc_with("Under the altar", &[pic]) })).unwrap();
        let pid = page["id"].as_i64().unwrap();
        assert_eq!(call(&s, &ana, "notebook_get", scope.clone()).unwrap()["sections"][0]["pages"][0]["pictures"], 1);
        assert_eq!(call(&s, &dm, "notebook_get", json!({ "campaignId": cid })).unwrap()["shared"], json!([]));
        assert_eq!(status(call(&s, &dm, "page_get", json!({ "id": pid }))), 404);
        assert_eq!(status(call(&s, &dm, "image_get", json!({ "id": pic }))), 404);
        assert_eq!(status(call(&s, &dm, "notebook_get", scope.clone())), 404); // not his character
        assert_eq!(status(call(&s, &bo, "page_update", json!({ "id": pid, "title": "x", "content": doc_with("x", &[]) }))), 404);

        // Shared with the DM: he gets a live "new" event, sees the section and its page (unread).
        let mut rx = s.live.subscribe();
        call(&s, &ana, "section_share", json!({ "id": sid, "userIds": [dm_id] })).unwrap();
        let event = rx.try_recv().unwrap();
        assert_eq!(event.users, vec![dm_id]);
        assert!(event.payload.contains("\"shared\":true") && event.payload.contains("Maps"));
        let dm_view = call(&s, &dm, "notebook_get", json!({ "campaignId": cid })).unwrap();
        assert_eq!(dm_view["shared"][0]["name"], "Maps");
        assert_eq!(dm_view["shared"][0]["authorName"], "Ana");
        assert_eq!(dm_view["shared"][0]["sharedWith"], json!([])); // only the author sees who
        assert_eq!(dm_view["shared"][0]["pages"][0]["unread"], true);
        assert_eq!(call(&s, &dm, "notebook_unread", json!({})).unwrap(), json!([{ "campaignId": cid, "count": 1 }]));
        assert_eq!(call(&s, &dm, "page_get", json!({ "id": pid })).unwrap()["content"]["content"][0]["content"][0]["text"], "Under the altar");
        assert!(call(&s, &dm, "image_get", json!({ "id": pic })).is_ok());
        assert_eq!(status(call(&s, &bo, "image_get", json!({ "id": pic }))), 404);
        call(&s, &dm, "page_read", json!({ "id": pid })).unwrap();
        assert_eq!(call(&s, &dm, "notebook_unread", json!({})).unwrap(), json!([]));
        // A new page in the shared section is shared too, and unread.
        call(&s, &ana, "page_create", json!({ "sectionId": sid, "title": "Tower" })).unwrap();
        assert_eq!(call(&s, &dm, "notebook_unread", json!({})).unwrap()[0]["count"], 1);
        // The DM can read but not write.
        assert_eq!(status(call(&s, &dm, "page_update", json!({ "id": pid, "title": "x", "content": doc_with("x", &[]) }))), 404);

        // Everyone, then taken back from Bo.
        call(&s, &ana, "section_share", json!({ "id": sid, "all": true })).unwrap();
        assert_eq!(call(&s, &bo, "notebook_get", json!({ "campaignId": cid })).unwrap()["shared"].as_array().unwrap().len(), 1);
        call(&s, &ana, "section_share", json!({ "id": sid, "userIds": [dm_id] })).unwrap();
        assert_eq!(call(&s, &bo, "notebook_get", json!({ "campaignId": cid })).unwrap()["shared"], json!([]));
        assert_eq!(status(call(&s, &bo, "image_get", json!({ "id": pic }))), 404);

        // Search finds titles and text, yours and shared with you.
        let found = call(&s, &dm, "notebook_search", json!({ "campaignId": cid, "q": "altar" })).unwrap();
        assert_eq!(found[0]["title"], "Crypt");
        assert!(found[0]["snippet"].as_str().unwrap().contains("altar"));
        assert_eq!(call(&s, &bo, "notebook_search", json!({ "campaignId": cid, "q": "altar" })).unwrap(), json!([]));

        // Nobody can expose someone else's picture by putting it in their page.
        let bo_sec = call(&s, &bo, "section_create", json!({ "campaignId": cid, "name": "Mine" })).unwrap();
        assert_eq!(status(call(&s, &bo, "page_create", json!({ "sectionId": bo_sec["id"], "content": doc_with("", &[pic]) }))), 422);

        // Pages move between sections and indent; sections reorder.
        let lore = call(&s, &ana, "section_create", json!({ "characterId": vex_id, "name": "Lore", "color": "nope" })).unwrap();
        assert_eq!(lore["color"], "red");
        call(&s, &ana, "pages_reorder", json!({ "sectionId": lore["id"], "pages": [{ "id": pid, "indent": 1 }] })).unwrap();
        call(&s, &ana, "sections_reorder", json!({ "ids": [lore["id"], sid] })).unwrap();
        let mine = call(&s, &ana, "notebook_get", scope.clone()).unwrap();
        assert_eq!(mine["sections"][0]["name"], "Lore");
        assert_eq!(mine["sections"][0]["pages"][0]["indent"], 1);

        // A character outside any campaign keeps a notebook but can't share it.
        let solo = call(&s, &ana, "character_create", json!({ "data": { "name": "Solo" } })).unwrap();
        let diary = call(&s, &ana, "section_create", json!({ "characterId": solo["id"], "name": "Diary" })).unwrap();
        assert_eq!(status(call(&s, &ana, "section_share", json!({ "id": diary["id"], "all": true }))), 422);
        assert_eq!(status(call(&s, &ana, "section_share", json!({ "id": sid, "userIds": [9999] }))), 422);

        // Deleting the page deletes its picture; deleting the character deletes its notebook.
        call(&s, &ana, "page_delete", json!({ "id": pid })).unwrap();
        assert_eq!(status(call(&s, &ana, "image_get", json!({ "id": pic }))), 404);
        call(&s, &ana, "character_delete", json!({ "id": vex_id })).unwrap();
        assert_eq!(call(&s, &dm, "notebook_get", json!({ "campaignId": cid })).unwrap()["shared"], json!([]));
    }

    #[test]
    fn party_and_initiative() {
        let s = state();
        let dm = join(&s, "Domen", None);
        let camp = call(&s, &dm, "campaign_create", json!({ "name": "Table" })).unwrap();
        let cid = camp["id"].as_i64().unwrap();
        let ana = join(&s, "Ana", camp["inviteCode"].as_str());
        let outsider = player(&s, "Eve");
        call(&s, &ana, "character_create", json!({ "data": { "name": "Vex" }, "campaignId": cid })).unwrap();
        let party = call(&s, &dm, "party_get", json!({ "id": cid })).unwrap();
        assert_eq!(party[0]["data"]["name"], "Vex");
        assert_eq!(party[0]["ownerName"], "Ana");
        assert_eq!(status(call(&s, &outsider, "party_get", json!({ "id": cid }))), 404);

        assert!(call(&s, &ana, "initiative_get", json!({ "id": cid })).unwrap().is_null());
        let tracker = json!({ "round": 1, "turnId": "g", "entries": [
            { "id": "v", "name": "Vex", "init": 17 }, { "id": "g", "name": "Goblin", "init": 12, "hidden": true },
        ]});
        assert_eq!(status(call(&s, &ana, "initiative_set", json!({ "id": cid, "tracker": tracker }))), 403);
        let mut rx = s.live.subscribe();
        call(&s, &dm, "initiative_set", json!({ "id": cid, "tracker": tracker })).unwrap();
        assert!(rx.try_recv().unwrap().payload.contains("initiative"));
        assert_eq!(call(&s, &dm, "initiative_get", json!({ "id": cid })).unwrap()["entries"].as_array().unwrap().len(), 2);
        let seen = call(&s, &ana, "initiative_get", json!({ "id": cid })).unwrap();
        assert_eq!(seen["entries"].as_array().unwrap().len(), 1);
        assert_eq!(seen["turnId"], "hidden");
        // A player rolls for their own character, once.
        let vex_id = party[0]["id"].clone();
        let t2 = json!({ "round": 1, "turnId": null, "entries": [{ "id": "v", "name": "Vex", "init": null, "characterId": vex_id }] });
        call(&s, &dm, "initiative_set", json!({ "id": cid, "tracker": t2 })).unwrap();
        assert_eq!(status(call(&s, &dm, "initiative_roll", json!({ "id": cid, "characterId": vex_id, "value": 14 }))), 403);
        call(&s, &ana, "initiative_roll", json!({ "id": cid, "characterId": vex_id, "value": 14 })).unwrap();
        assert_eq!(call(&s, &dm, "initiative_get", json!({ "id": cid })).unwrap()["entries"][0]["init"], 14);
        assert_eq!(status(call(&s, &ana, "initiative_roll", json!({ "id": cid, "characterId": vex_id, "value": 20 }))), 422);
        call(&s, &dm, "initiative_set", json!({ "id": cid, "tracker": null })).unwrap();
        assert!(call(&s, &ana, "initiative_get", json!({ "id": cid })).unwrap().is_null());
    }

    #[test]
    fn removing_players() {
        let s = state();
        let admin = join(&s, "Domen", None);
        let ana = player(&s, "Ana");
        let bo = player(&s, "Bo");
        let id_of = |t: &str| call(&s, t, "auth_me", json!({})).unwrap()["id"].as_i64().unwrap();
        let (ana_id, bo_id) = (id_of(&ana), id_of(&bo));
        // Ana runs a campaign Bo plays in, and has a character in it with a notebook.
        let camp = call(&s, &ana, "campaign_create", json!({ "name": "Ana's table" })).unwrap();
        let cid = camp["id"].as_i64().unwrap();
        call(&s, &bo, "campaign_join", json!({ "code": camp["inviteCode"] })).unwrap();
        let vex = call(&s, &ana, "character_create", json!({ "data": { "name": "Vex" }, "campaignId": cid })).unwrap();
        let vex_id = vex["id"].as_i64().unwrap();
        call(&s, &ana, "section_create", json!({ "characterId": vex_id, "name": "Diary" })).unwrap();
        // And a campaign of her own nobody else is in.
        let solo = call(&s, &ana, "campaign_create", json!({ "name": "Solo" })).unwrap();

        assert_eq!(status(call(&s, &ana, "user_remove", json!({ "userId": bo_id }))), 403);
        assert_eq!(status(call(&s, &admin, "user_remove", json!({ "userId": id_of(&admin) }))), 422);
        let users = call(&s, &admin, "users_list", json!({})).unwrap();
        assert_eq!(users.as_array().unwrap().iter().find(|u| u["username"] == "Ana").unwrap()["characters"], 1);

        // Ana's characters go to Bo.
        let r = call(&s, &admin, "user_remove", json!({ "userId": ana_id, "transferTo": bo_id })).unwrap();
        assert_eq!(r["characters"], 1);
        assert_eq!(status(call(&s, &ana, "auth_me", json!({}))), 401); // logged out
        let got = call(&s, &bo, "character_get", json!({ "id": vex_id })).unwrap();
        assert_eq!(got["isOwner"], true);
        assert_eq!(got["campaignId"], cid); // Bo is in that campaign, so it stays
        assert_eq!(call(&s, &bo, "notebook_get", json!({ "characterId": vex_id })).unwrap()["sections"][0]["name"], "Diary");
        // Bo is the campaign's DM now; Ana's empty campaign is gone.
        assert_eq!(call(&s, &bo, "campaigns_list", json!({})).unwrap()[0]["role"], "dm");
        assert_eq!(r["campaignsDeleted"], 1);
        assert_eq!(status(call(&s, &admin, "campaign_rename", json!({ "id": solo["id"], "name": "x" }))), 404);

        // Removing Bo without handing over deletes his characters.
        call(&s, &admin, "user_remove", json!({ "userId": bo_id })).unwrap();
        assert_eq!(status(call(&s, &admin, "character_get", json!({ "id": vex_id }))), 404);
        assert_eq!(call(&s, &admin, "users_list", json!({})).unwrap().as_array().unwrap().len(), 1);
    }

    #[test]
    fn srd_for_the_web_client() {
        let s = state();
        let t = player(&s, "Ana");
        let files = call(&s, &t, "srd_files", json!({ "ruleset": "2014", "names": ["Conditions"] })).unwrap();
        assert!(files["Conditions"].as_str().unwrap().contains("Blinded"));
        assert_eq!(status(call(&s, &t, "srd_files", json!({ "ruleset": "2014", "names": ["Nope"] }))), 404);
        assert_eq!(status(dispatch(&s, "srd_files", None, json!({ "ruleset": "2014", "names": [] }))), 401);
    }

    #[test]
    fn pins_lockout_and_admin_reset() {
        let s = state();
        let admin = player(&s, "Domen");
        let ana = player(&s, "Ana");
        let login = |pin: &str| dispatch(&s, "auth_login", None, json!({ "username": "Ana", "pin": pin }));
        for _ in 0..5 {
            assert_eq!(status(login("0000")), 401);
        }
        // Locked now, even with the right PIN.
        assert_eq!(status(login("1234")), 429);

        // Curating the libraries: the admin, or anyone who DMs a campaign.
        assert_eq!(call(&s, &admin, "auth_me", json!({})).unwrap()["canCurate"], true);
        assert_eq!(call(&s, &ana, "auth_me", json!({})).unwrap()["canCurate"], false);
        call(&s, &ana, "campaign_create", json!({ "name": "Table" })).unwrap();
        assert_eq!(call(&s, &ana, "auth_me", json!({})).unwrap()["canCurate"], true);

        // Only the admin lists players and resets PINs.
        assert_eq!(status(call(&s, &ana, "users_list", json!({}))), 403);
        let users = call(&s, &admin, "users_list", json!({})).unwrap();
        let ana_id = users.as_array().unwrap().iter().find(|u| u["username"] == "Ana").unwrap()["id"].clone();
        assert_eq!(status(call(&s, &ana, "user_reset_pin", json!({ "userId": ana_id }))), 403);
        call(&s, &admin, "user_reset_pin", json!({ "userId": ana_id })).unwrap();
        assert_eq!(status(call(&s, &ana, "auth_me", json!({}))), 401); // logged out everywhere
        let st = dispatch(&s, "auth_status", None, json!({})).unwrap();
        assert_eq!(st["players"][0], json!({ "name": "Ana", "hasPin": false }));

        // Changing your own PIN needs the current one.
        let t = dispatch(&s, "auth_login", None, json!({ "username": "Domen", "pin": "1234" })).unwrap()["token"].as_str().unwrap().to_string();
        assert_eq!(status(call(&s, &t, "auth_set_pin", json!({ "current": "1111", "pin": "5555" }))), 403);
        call(&s, &t, "auth_set_pin", json!({ "current": "1234", "pin": "5555" })).unwrap();
        assert!(dispatch(&s, "auth_login", None, json!({ "username": "Domen", "pin": "5555" })).is_ok());
    }
}
