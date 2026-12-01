//! Notes: text and pictures, private to their author until shared.
//!
//! - A note belongs to one of the author's characters (players' notes; the character's campaign is
//!   who it can be shared with) or to a campaign (DM handouts, or anyone's campaign notes).
//! - Only the author sees, edits, shares and deletes it. Not even the DM reads private notes.
//! - Sharing: with chosen members of the note's campaign, or everyone in it (including people who
//!   join later). Shared notes stay live: edits show up for everyone it's shared with, and
//!   unsharing takes it away again.
//! - Recipients get a live "note" event; `shared: true` means it's new to them (the app pops up a
//!   card). Unread = shared with you and not opened yet.

use std::collections::BTreeSet;
use std::sync::Arc;

use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::User;
use crate::error::{ApiError, ApiResult};
use crate::live::Event;
use crate::rpc::{check_id, members, query_json, query_one, role};
use crate::AppState;

const MAX_TITLE: usize = 200;
const MAX_BODY: usize = 50_000;
const MAX_IMAGES: usize = 40;

/// The campaign a note can be shared in: its own, or its character's current one.
const EFFECTIVE_CAMPAIGN: &str = "COALESCE(n.campaign_id, (SELECT campaign_id FROM characters WHERE id = n.character_id))";

/// SQL: note `n` is visible to user ?1.
pub fn visible_sql() -> String {
    format!(
        "(n.author_id = ?1 OR (
            EXISTS (SELECT 1 FROM campaign_members m WHERE m.user_id = ?1 AND m.campaign_id = {EFFECTIVE_CAMPAIGN})
            AND (n.share_all OR EXISTS (SELECT 1 FROM note_shares s WHERE s.note_id = n.id AND s.user_id = ?1))))"
    )
}

/// A note as user ?1 sees it. Only the author sees who it's shared with.
fn note_json() -> String {
    format!(
        "json_object('id', n.id, 'authorId', n.author_id, 'authorName', u.username,
            'campaignId', n.campaign_id, 'characterId', n.character_id, 'sharedIn', {EFFECTIVE_CAMPAIGN},
            'title', n.title, 'body', n.body, 'images', json(n.images),
            'mine', json(CASE WHEN n.author_id = ?1 THEN 'true' ELSE 'false' END),
            'shareAll', json(CASE WHEN n.share_all THEN 'true' ELSE 'false' END),
            'sharedWith', CASE WHEN n.author_id = ?1
                THEN json((SELECT json_group_array(user_id) FROM note_shares WHERE note_id = n.id)) ELSE json('[]') END,
            'unread', json(CASE WHEN n.author_id <> ?1
                AND NOT EXISTS (SELECT 1 FROM note_reads r WHERE r.note_id = n.id AND r.user_id = ?1) THEN 'true' ELSE 'false' END),
            'updatedAt', n.updated_at)"
    )
}

const FROM_NOTES: &str = "FROM notes n LEFT JOIN users u ON u.id = n.author_id";

fn get(conn: &Connection, user: &User, id: i64) -> ApiResult<Value> {
    check_id(id)?;
    let sql = format!("SELECT {} {FROM_NOTES} WHERE n.id = ?2 AND {}", note_json(), visible_sql());
    query_one(conn, &sql, params![user.id, id])?.ok_or_else(|| ApiError::not_found("Note not found"))
}

struct Owned {
    author: i64,
    campaign: Option<i64>,
    title: String,
    images: Vec<i64>,
}

/// The note, if `user` wrote it (others get 404, as if it didn't exist).
fn own(conn: &Connection, user: &User, id: i64) -> ApiResult<Owned> {
    check_id(id)?;
    let row = conn
        .query_row(
            &format!("SELECT n.author_id, {EFFECTIVE_CAMPAIGN}, n.title, n.images FROM notes n WHERE n.id = ?1"),
            [id],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Option<i64>>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?)),
        )
        .optional()?;
    match row {
        Some((author, campaign, title, images)) if author == user.id => {
            Ok(Owned { author, campaign, title, images: serde_json::from_str(&images).unwrap_or_default() })
        }
        _ => Err(ApiError::not_found("Note not found")),
    }
}

/// Everyone (but the author) a note is shared with right now.
fn recipients(conn: &Connection, id: i64) -> ApiResult<BTreeSet<i64>> {
    let row: Option<(i64, Option<i64>, bool)> = conn
        .query_row(
            &format!("SELECT n.author_id, {EFFECTIVE_CAMPAIGN}, n.share_all FROM notes n WHERE n.id = ?1"),
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((author, Some(campaign), all)) = row else { return Ok(BTreeSet::new()) };
    let in_campaign: BTreeSet<i64> = members(conn, campaign)?.into_iter().collect();
    let chosen: BTreeSet<i64> = if all {
        in_campaign
    } else {
        let mut stmt = conn.prepare("SELECT user_id FROM note_shares WHERE note_id = ?1")?;
        let ids = stmt.query_map([id], |r| r.get(0))?.collect::<Result<BTreeSet<i64>, _>>()?;
        ids.intersection(&in_campaign).copied().collect()
    };
    Ok(chosen.into_iter().filter(|&u| u != author).collect())
}

fn send(state: &AppState, users: impl IntoIterator<Item = i64>, payload: Value) {
    let users: Vec<i64> = users.into_iter().collect();
    if !users.is_empty() {
        let _ = state.live.send(Arc::new(Event { users, payload: payload.to_string() }));
    }
}

/// Pictures a note may show: ones the author uploaded (or built-in ones), or already in the note.
/// Stops anyone from making someone else's private picture readable by putting its id in a note.
fn check_images(conn: &Connection, user: &User, images: &[i64], already: &[i64]) -> ApiResult<()> {
    if images.len() > MAX_IMAGES {
        return Err(ApiError::new(422, format!("A note can hold at most {MAX_IMAGES} pictures")));
    }
    for &id in images.iter().filter(|id| !already.contains(id)) {
        let owner: Option<Option<i64>> = conn.query_row("SELECT owner_id FROM images WHERE id = ?1", [id], |r| r.get(0)).optional()?;
        match owner {
            Some(o) if o.is_none() || o == Some(user.id) => {}
            _ => return Err(ApiError::new(422, "That picture isn't yours to use")),
        }
    }
    Ok(())
}

fn check_text(title: &str, body: &str) -> ApiResult<()> {
    if title.chars().count() > MAX_TITLE || body.len() > MAX_BODY {
        return Err(ApiError::new(422, "That note is too long"));
    }
    Ok(())
}

// ---------------------------------------------------------------- commands

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Scope {
    character_id: Option<i64>,
    campaign_id: Option<i64>,
}

/// Your notes in a scope (a character of yours, or a campaign you're in), plus the notes others
/// shared with you in the same campaign.
pub fn list(conn: &Connection, user: &User, a: Scope) -> ApiResult<Value> {
    let (mine_where, campaign): (String, Option<i64>) = match (a.character_id, a.campaign_id) {
        (Some(ch), None) => {
            check_id(ch)?;
            let row: Option<(Option<i64>, Option<i64>)> = conn
                .query_row("SELECT owner_id, campaign_id FROM characters WHERE id = ?1", [ch], |r| Ok((r.get(0)?, r.get(1)?)))
                .optional()?;
            match row {
                Some((owner, campaign)) if owner == Some(user.id) => (format!("n.character_id = {ch}"), campaign),
                _ => return Err(ApiError::not_found("Character not found")),
            }
        }
        (None, Some(c)) => {
            role(conn, user.id, c)?.ok_or_else(|| ApiError::not_found("Campaign not found"))?;
            (format!("n.campaign_id = {c}"), Some(c))
        }
        _ => return Err(ApiError::bad_request("Give a characterId or a campaignId")),
    };
    let mine = query_json(
        conn,
        &format!("SELECT {} {FROM_NOTES} WHERE n.author_id = ?1 AND {mine_where} ORDER BY n.updated_at DESC", note_json()),
        [user.id],
    )?;
    let shared = match campaign {
        Some(c) => query_json(
            conn,
            &format!(
                "SELECT {} {FROM_NOTES} WHERE n.author_id <> ?1 AND {EFFECTIVE_CAMPAIGN} = ?2 AND {} ORDER BY n.updated_at DESC",
                note_json(),
                visible_sql()
            ),
            params![user.id, c],
        )?,
        None => Vec::new(),
    };
    Ok(json!({ "mine": mine, "shared": shared }))
}

/// Per campaign, how many notes shared with you you haven't opened (for the dots on the list).
pub fn unread(conn: &Connection, user: &User) -> ApiResult<Value> {
    let sql = format!(
        "SELECT json_object('campaignId', c, 'count', count(*)) FROM (
            SELECT {EFFECTIVE_CAMPAIGN} AS c FROM notes n
            WHERE n.author_id <> ?1 AND {}
              AND NOT EXISTS (SELECT 1 FROM note_reads r WHERE r.note_id = n.id AND r.user_id = ?1))
         GROUP BY c",
        visible_sql()
    );
    Ok(Value::Array(query_json(conn, &sql, [user.id])?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateArgs {
    character_id: Option<i64>,
    campaign_id: Option<i64>,
    #[serde(default)]
    title: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    images: Vec<i64>,
}

pub fn create(conn: &Connection, user: &User, a: CreateArgs) -> ApiResult<Value> {
    match (a.character_id, a.campaign_id) {
        (Some(ch), None) => {
            check_id(ch)?;
            let owner: Option<Option<i64>> =
                conn.query_row("SELECT owner_id FROM characters WHERE id = ?1", [ch], |r| r.get(0)).optional()?;
            if owner != Some(Some(user.id)) {
                return Err(ApiError::not_found("Character not found"));
            }
        }
        (None, Some(c)) => {
            role(conn, user.id, c)?.ok_or_else(|| ApiError::not_found("Campaign not found"))?;
        }
        _ => return Err(ApiError::bad_request("Give a characterId or a campaignId")),
    }
    check_text(&a.title, &a.body)?;
    check_images(conn, user, &a.images, &[])?;
    let id: i64 = conn.query_row(
        "INSERT INTO notes (author_id, character_id, campaign_id, title, body, images) VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id",
        params![user.id, a.character_id, a.campaign_id, a.title, a.body, json!(a.images).to_string()],
        |r| r.get(0),
    )?;
    get(conn, user, id)
}

#[derive(Deserialize)]
pub struct UpdateArgs {
    id: i64,
    title: String,
    body: String,
    images: Vec<i64>,
}

pub fn update(state: &AppState, conn: &Connection, user: &User, a: UpdateArgs) -> ApiResult<Value> {
    let note = own(conn, user, a.id)?;
    check_text(&a.title, &a.body)?;
    check_images(conn, user, &a.images, &note.images)?;
    conn.execute(
        "UPDATE notes SET title = ?1, body = ?2, images = ?3, updated_at = datetime('now') WHERE id = ?4",
        params![a.title, a.body, json!(a.images).to_string(), a.id],
    )?;
    // Pictures taken out of the note are gone for good (they were the author's own).
    for id in note.images.iter().filter(|id| !a.images.contains(id)) {
        conn.execute("DELETE FROM images WHERE id = ?1 AND owner_id = ?2", params![id, note.author])?;
    }
    send(state, recipients(conn, a.id)?, json!({ "type": "note", "id": a.id, "campaignId": note.campaign, "shared": false }));
    get(conn, user, a.id)
}

pub fn delete(state: &AppState, conn: &Connection, user: &User, id: i64) -> ApiResult<Value> {
    let note = own(conn, user, id)?;
    let had = recipients(conn, id)?;
    conn.execute("DELETE FROM notes WHERE id = ?1", [id])?;
    for img in &note.images {
        conn.execute("DELETE FROM images WHERE id = ?1 AND owner_id = ?2", params![img, note.author])?;
    }
    send(state, had, json!({ "type": "note", "id": id, "campaignId": note.campaign, "shared": false }));
    Ok(Value::Null)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareArgs {
    id: i64,
    #[serde(default)]
    all: bool,
    #[serde(default)]
    user_ids: Vec<i64>,
}

pub fn share(state: &AppState, conn: &Connection, user: &User, a: ShareArgs) -> ApiResult<Value> {
    let note = own(conn, user, a.id)?;
    let Some(campaign) = note.campaign else {
        return Err(ApiError::new(422, "Put this character in a campaign to share its notes"));
    };
    let in_campaign = members(conn, campaign)?;
    if let Some(stranger) = a.user_ids.iter().find(|u| !in_campaign.contains(u)) {
        return Err(ApiError::new(422, format!("Player {stranger} isn't in this campaign")));
    }
    let before = recipients(conn, a.id)?;
    conn.execute("UPDATE notes SET share_all = ?1 WHERE id = ?2", params![a.all, a.id])?;
    conn.execute("DELETE FROM note_shares WHERE note_id = ?1", [a.id])?;
    for u in a.user_ids.iter().filter(|&&u| u != user.id) {
        conn.execute("INSERT OR IGNORE INTO note_shares (note_id, user_id) VALUES (?1, ?2)", params![a.id, u])?;
    }
    let after = recipients(conn, a.id)?;
    let added: Vec<i64> = after.difference(&before).copied().collect();
    // Shared again after being taken away: it's new to them again.
    for u in &added {
        conn.execute("DELETE FROM note_reads WHERE note_id = ?1 AND user_id = ?2", params![a.id, u])?;
    }
    send(
        state,
        added.iter().copied(),
        json!({
            "type": "note", "id": a.id, "campaignId": campaign, "shared": true,
            "title": note.title, "by": user.username, "imageId": note.images.first(),
        }),
    );
    let others: Vec<i64> = before.union(&after).filter(|u| !added.contains(u)).copied().collect();
    send(state, others, json!({ "type": "note", "id": a.id, "campaignId": campaign, "shared": false }));
    get(conn, user, a.id)
}

/// Marks a note shared with you as opened.
pub fn read(conn: &Connection, user: &User, id: i64) -> ApiResult<Value> {
    get(conn, user, id)?; // must be visible
    conn.execute("INSERT OR IGNORE INTO note_reads (note_id, user_id) VALUES (?1, ?2)", params![id, user.id])?;
    Ok(Value::Null)
}

/// Before a character or campaign is deleted (its notes go with it): their pictures too.
pub fn delete_images_of(conn: &Connection, column: &str, id: i64) -> ApiResult<()> {
    let sql = format!(
        "DELETE FROM images WHERE id IN (
            SELECT p.value FROM notes n, json_each(n.images) p WHERE n.{column} = ?1 AND p.value IS NOT NULL)
         AND owner_id IN (SELECT author_id FROM notes WHERE {column} = ?1)"
    );
    conn.execute(&sql, [id])?;
    Ok(())
}
