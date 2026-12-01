//! Notebooks, OneNote-style: sections (coloured tabs) holding pages of rich text with pictures.
//!
//! - Every character has a notebook (written by its owner), and every campaign has one per member
//!   (the DM's handouts live there). A notebook is just the sections with that scope and author.
//! - A section is private to its author until shared, even from the DM and the admin: with chosen
//!   members of its campaign (a character's sections: the character's current campaign) or everyone
//!   in it, including people who join later. Everything in a shared section is shared, pages added
//!   later too. Recipients read; only the author writes.
//! - Pages are TipTap/ProseMirror JSON. Pictures inside are `noteImage` nodes holding an image id;
//!   the server pulls out the ids (picture privacy, see rpc.rs image_get) and the plain text (search,
//!   previews) on every save.
//! - Live: recipients get `notebook` events. `shared: true` = a section was just shared with you
//!   (the app pops up a card). A page is unread until you open it after its last change.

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

const MAX_NAME: usize = 120;
const MAX_CONTENT: usize = 2 * 1024 * 1024;
const MAX_IMAGES: usize = 200;
const MAX_INDENT: i64 = 2;
pub const COLORS: &[&str] = &["red", "orange", "gold", "green", "teal", "blue", "purple", "pink", "slate"];

/// The campaign a section can be shared in: its own, or its character's current one.
const EFFECTIVE_CAMPAIGN: &str = "COALESCE(s.campaign_id, (SELECT campaign_id FROM characters WHERE id = s.character_id))";

/// SQL: section `s` is visible to user ?1.
pub fn section_visible_sql() -> String {
    format!(
        "(s.author_id = ?1 OR (
            EXISTS (SELECT 1 FROM campaign_members m WHERE m.user_id = ?1 AND m.campaign_id = {EFFECTIVE_CAMPAIGN})
            AND (s.share_all OR EXISTS (SELECT 1 FROM section_shares x WHERE x.section_id = s.id AND x.user_id = ?1))))"
    )
}

/// SQL: page `p` (in section `s`) changed since user ?1 last opened it, and isn't theirs.
const PAGE_UNREAD: &str = "(s.author_id <> ?1 AND NOT EXISTS
    (SELECT 1 FROM page_reads r WHERE r.page_id = p.id AND r.user_id = ?1 AND r.read_at >= p.updated_at))";

fn page_summary_json() -> String {
    format!(
        "json_object('id', p.id, 'sectionId', p.section_id, 'title', p.title, 'indent', p.indent,
            'position', p.position, 'updatedAt', p.updated_at, 'snippet', substr(p.text, 1, 160),
            'pictures', json_array_length(p.images),
            'unread', json(CASE WHEN {PAGE_UNREAD} THEN 'true' ELSE 'false' END))"
    )
}

/// A section as user ?1 sees it, with its pages (summaries). Only the author sees who it's shared with.
fn section_json() -> String {
    format!(
        "json_object('id', s.id, 'authorId', s.author_id, 'authorName', u.username,
            'characterId', s.character_id, 'campaignId', s.campaign_id, 'sharedIn', {EFFECTIVE_CAMPAIGN},
            'name', s.name, 'color', s.color, 'icon', s.icon, 'position', s.position,
            'mine', json(CASE WHEN s.author_id = ?1 THEN 'true' ELSE 'false' END),
            'shareAll', json(CASE WHEN s.share_all THEN 'true' ELSE 'false' END),
            'sharedWith', CASE WHEN s.author_id = ?1
                THEN json((SELECT json_group_array(user_id) FROM section_shares WHERE section_id = s.id)) ELSE json('[]') END,
            'pages', json((SELECT json_group_array(json(pj)) FROM
                (SELECT {} AS pj FROM note_pages p WHERE p.section_id = s.id ORDER BY p.position, p.id))))",
        page_summary_json()
    )
}

const FROM_SECTIONS: &str = "FROM note_sections s LEFT JOIN users u ON u.id = s.author_id";

// ---------------------------------------------------------------- helpers

fn section(conn: &Connection, user: &User, id: i64) -> ApiResult<Value> {
    check_id(id)?;
    let sql = format!("SELECT {} {FROM_SECTIONS} WHERE s.id = ?2 AND {}", section_json(), section_visible_sql());
    query_one(conn, &sql, params![user.id, id])?.ok_or_else(|| ApiError::not_found("Section not found"))
}

struct Owned {
    campaign: Option<i64>,
    name: String,
}

/// The section, if `user` wrote it (others get 404, as if it didn't exist).
fn own_section(conn: &Connection, user: &User, id: i64) -> ApiResult<Owned> {
    check_id(id)?;
    let row: Option<(i64, Option<i64>, String)> = conn
        .query_row(
            &format!("SELECT s.author_id, {EFFECTIVE_CAMPAIGN}, s.name FROM note_sections s WHERE s.id = ?1"),
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    match row {
        Some((author, campaign, name)) if author == user.id => Ok(Owned { campaign, name }),
        _ => Err(ApiError::not_found("Section not found")),
    }
}

/// The section a page of `user`'s is in.
fn own_page(conn: &Connection, user: &User, id: i64) -> ApiResult<(i64, Vec<i64>)> {
    check_id(id)?;
    let row: Option<(i64, String)> =
        conn.query_row("SELECT section_id, images FROM note_pages WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
    let (section_id, images) = row.ok_or_else(|| ApiError::not_found("Page not found"))?;
    own_section(conn, user, section_id).map_err(|_| ApiError::not_found("Page not found"))?;
    Ok((section_id, serde_json::from_str(&images).unwrap_or_default()))
}

/// Everyone (but the author) a section is shared with right now.
fn recipients(conn: &Connection, id: i64) -> ApiResult<BTreeSet<i64>> {
    let row: Option<(i64, Option<i64>, bool)> = conn
        .query_row(
            &format!("SELECT s.author_id, {EFFECTIVE_CAMPAIGN}, s.share_all FROM note_sections s WHERE s.id = ?1"),
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let Some((author, Some(campaign), all)) = row else { return Ok(BTreeSet::new()) };
    let in_campaign: BTreeSet<i64> = members(conn, campaign)?.into_iter().collect();
    let chosen: BTreeSet<i64> = if all {
        in_campaign
    } else {
        let mut stmt = conn.prepare("SELECT user_id FROM section_shares WHERE section_id = ?1")?;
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

/// Tells everyone a section is shared with that it changed (their notebook reloads).
fn changed(state: &AppState, conn: &Connection, section_id: i64, campaign: Option<i64>, page: Option<i64>) -> ApiResult<()> {
    send(
        state,
        recipients(conn, section_id)?,
        json!({ "type": "notebook", "sectionId": section_id, "pageId": page, "campaignId": campaign, "shared": false }),
    );
    Ok(())
}

/// A picture may go into a page if its writer uploaded it (or it's built in), or it's already there.
fn check_images(conn: &Connection, user: &User, images: &[i64], already: &[i64]) -> ApiResult<()> {
    if images.len() > MAX_IMAGES {
        return Err(ApiError::new(422, format!("A page can hold at most {MAX_IMAGES} pictures")));
    }
    for &id in images.iter().filter(|id| !already.contains(id)) {
        let owner: Option<Option<i64>> = conn.query_row("SELECT owner_id FROM images WHERE id = ?1", [id], |r| r.get(0)).optional()?;
        match owner {
            Some(o) if o.is_none() || o == Some(user.id) => {}
            Some(_) => return Err(ApiError::new(422, "That picture isn't yours to use")),
            None => {} // gone; it just shows nothing
        }
    }
    Ok(())
}

/// Plain text (for search and previews) and picture ids out of a page's content.
pub fn digest(content: &Value) -> (String, Vec<i64>) {
    fn walk(node: &Value, text: &mut String, images: &mut Vec<i64>) {
        match node.get("type").and_then(Value::as_str) {
            Some("text") => text.push_str(node.get("text").and_then(Value::as_str).unwrap_or("")),
            Some("hardBreak") => text.push('\n'),
            Some("noteImage") => {
                if let Some(id) = node.pointer("/attrs/id").and_then(Value::as_i64) {
                    if !images.contains(&id) {
                        images.push(id);
                    }
                }
            }
            _ => {}
        }
        if let Some(children) = node.get("content").and_then(Value::as_array) {
            for c in children {
                walk(c, text, images);
            }
            // Blocks end a line, so words from neighbouring paragraphs don't run together.
            if !text.is_empty() && !text.ends_with('\n') && node.get("type").and_then(Value::as_str) != Some("text") {
                text.push('\n');
            }
        }
    }
    let (mut text, mut images) = (String::new(), Vec::new());
    walk(content, &mut text, &mut images);
    (text.trim().to_string(), images)
}

fn check_content(content: &Value) -> ApiResult<String> {
    if content.get("type").and_then(Value::as_str) != Some("doc") {
        return Err(ApiError::bad_request("A page's content must be a document"));
    }
    let s = content.to_string();
    if s.len() > MAX_CONTENT {
        return Err(ApiError::new(422, "That page is too big. Split it into a few pages"));
    }
    Ok(s)
}

fn clean_name(name: &str) -> ApiResult<String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > MAX_NAME {
        return Err(ApiError::new(422, format!("Names are 1–{MAX_NAME} characters")));
    }
    Ok(name.to_string())
}

fn clean_color(color: &str) -> String {
    if COLORS.contains(&color) { color.to_string() } else { "red".to_string() }
}

/// Deletes pictures nothing uses any more (after pages or sections went away).
pub(crate) fn delete_unused_images(conn: &Connection, ids: &[i64], owner: i64) -> ApiResult<()> {
    for id in ids {
        conn.execute(
            "DELETE FROM images WHERE id = ?1 AND owner_id = ?2
               AND NOT EXISTS (SELECT 1 FROM note_pages p, json_each(p.images) j WHERE j.value = ?1)
               AND NOT EXISTS (SELECT 1 FROM characters c WHERE json_extract(c.data, '$.portraitId') = ?1
                     OR EXISTS (SELECT 1 FROM json_each(c.data, '$.companions') j WHERE json_extract(j.value, '$.imageId') = ?1))
               AND NOT EXISTS (SELECT 1 FROM class_info k, json_each(k.data, '$.pages') j WHERE j.value = ?1)",
            params![id, owner],
        )?;
    }
    Ok(())
}

fn images_in(conn: &Connection, where_sql: &str, id: i64) -> ApiResult<Vec<(i64, i64)>> {
    let sql = format!(
        "SELECT DISTINCT j.value, s.author_id FROM note_sections s JOIN note_pages p ON p.section_id = s.id, json_each(p.images) j
         WHERE {where_sql}"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
    Ok(rows)
}

/// Before a character or campaign is deleted (its notebook goes with it): the pictures too.
pub fn delete_images_of(conn: &Connection, column: &str, id: i64) -> ApiResult<()> {
    let found = images_in(conn, &format!("s.{column} = ?1"), id)?;
    // The pages go first (by the caller's delete), so check "unused" afterwards would be cleaner,
    // but these pictures were only ever placed in this notebook's pages by their author.
    conn.execute(&format!("DELETE FROM note_pages WHERE section_id IN (SELECT id FROM note_sections WHERE {column} = ?1)"), [id])?;
    for (img, owner) in found {
        delete_unused_images(conn, &[img], owner)?;
    }
    Ok(())
}

// ---------------------------------------------------------------- scope

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Scope {
    character_id: Option<i64>,
    campaign_id: Option<i64>,
}

/// Checks the scope is yours to write in; returns (SQL matching your sections in it, its campaign).
fn scope(conn: &Connection, user: &User, a: &Scope) -> ApiResult<(String, Option<i64>)> {
    match (a.character_id, a.campaign_id) {
        (Some(ch), None) => {
            check_id(ch)?;
            let row: Option<(Option<i64>, Option<i64>)> = conn
                .query_row("SELECT owner_id, campaign_id FROM characters WHERE id = ?1", [ch], |r| Ok((r.get(0)?, r.get(1)?)))
                .optional()?;
            match row {
                Some((owner, campaign)) if owner == Some(user.id) => Ok((format!("s.character_id = {ch}"), campaign)),
                _ => Err(ApiError::not_found("Character not found")),
            }
        }
        (None, Some(c)) => {
            check_id(c)?;
            role(conn, user.id, c)?.ok_or_else(|| ApiError::not_found("Campaign not found"))?;
            Ok((format!("s.campaign_id = {c}"), Some(c)))
        }
        _ => Err(ApiError::bad_request("Give a characterId or a campaignId")),
    }
}

// ---------------------------------------------------------------- commands

/// Your sections in a scope (with page lists) and the sections others shared with you in the
/// same campaign.
pub fn get(conn: &Connection, user: &User, a: Scope) -> ApiResult<Value> {
    let (mine_where, campaign) = scope(conn, user, &a)?;
    let mine = query_json(
        conn,
        &format!("SELECT {} {FROM_SECTIONS} WHERE s.author_id = ?1 AND {mine_where} ORDER BY s.position, s.id", section_json()),
        [user.id],
    )?;
    let shared = match campaign {
        Some(c) => query_json(
            conn,
            &format!(
                "SELECT {} {FROM_SECTIONS} WHERE s.author_id <> ?1 AND {EFFECTIVE_CAMPAIGN} = ?2 AND {}
                 ORDER BY u.username COLLATE NOCASE, s.position, s.id",
                section_json(),
                section_visible_sql()
            ),
            params![user.id, c],
        )?,
        None => Vec::new(),
    };
    Ok(json!({ "campaignId": campaign, "sections": mine, "shared": shared }))
}

/// Per campaign, how many pages shared with you changed since you last opened them.
pub fn unread(conn: &Connection, user: &User) -> ApiResult<Value> {
    let sql = format!(
        "SELECT json_object('campaignId', c, 'count', count(*)) FROM (
            SELECT {EFFECTIVE_CAMPAIGN} AS c FROM note_pages p JOIN note_sections s ON s.id = p.section_id
            WHERE s.author_id <> ?1 AND {} AND {PAGE_UNREAD})
         WHERE c IS NOT NULL GROUP BY c",
        section_visible_sql()
    );
    Ok(Value::Array(query_json(conn, &sql, [user.id])?))
}

#[derive(Deserialize)]
pub struct SearchArgs {
    #[serde(flatten)]
    scope: Scope,
    q: String,
}

/// Pages in the scope (yours and shared with you) whose title or text contains `q`.
pub fn search(conn: &Connection, user: &User, a: SearchArgs) -> ApiResult<Value> {
    let (mine_where, campaign) = scope(conn, user, &a.scope)?;
    let q = a.q.trim();
    if q.is_empty() {
        return Ok(json!([]));
    }
    let like = format!("%{}%", q.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"));
    let shared_where = match campaign {
        Some(c) => format!("(s.author_id <> ?1 AND {EFFECTIVE_CAMPAIGN} = {c} AND {})", section_visible_sql()),
        None => "0".to_string(),
    };
    let sql = format!(
        "SELECT json_object('pageId', p.id, 'sectionId', s.id, 'sectionName', s.name, 'color', s.color, 'title', p.title,
            'snippet', CASE WHEN instr(lower(p.text), lower(?2)) > 0
                THEN substr(p.text, max(1, instr(lower(p.text), lower(?2)) - 50), 140) ELSE substr(p.text, 1, 140) END)
         FROM note_pages p JOIN note_sections s ON s.id = p.section_id
         WHERE ((s.author_id = ?1 AND {mine_where}) OR {shared_where})
           AND (p.title LIKE ?3 ESCAPE '\\' OR p.text LIKE ?3 ESCAPE '\\')
         ORDER BY (p.title LIKE ?3 ESCAPE '\\') DESC, p.updated_at DESC LIMIT 40"
    );
    Ok(Value::Array(query_json(conn, &sql, params![user.id, q, like])?))
}

#[derive(Deserialize)]
pub struct SectionCreate {
    #[serde(flatten)]
    scope: Scope,
    name: String,
    #[serde(default)]
    color: String,
    #[serde(default)]
    icon: String,
}

pub fn section_create(conn: &Connection, user: &User, a: SectionCreate) -> ApiResult<Value> {
    let (mine_where, _) = scope(conn, user, &a.scope)?;
    let name = clean_name(&a.name)?;
    let next: i64 = conn.query_row(
        &format!("SELECT COALESCE(max(position), -1) + 1 FROM note_sections s WHERE s.author_id = ?1 AND {mine_where}"),
        [user.id],
        |r| r.get(0),
    )?;
    let id: i64 = conn.query_row(
        "INSERT INTO note_sections (author_id, character_id, campaign_id, name, color, icon, position)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id",
        params![user.id, a.scope.character_id, a.scope.campaign_id, name, clean_color(&a.color), a.icon.chars().take(8).collect::<String>(), next],
        |r| r.get(0),
    )?;
    section(conn, user, id)
}

#[derive(Deserialize)]
pub struct SectionUpdate {
    id: i64,
    name: String,
    color: String,
    #[serde(default)]
    icon: String,
}

pub fn section_update(state: &AppState, conn: &Connection, user: &User, a: SectionUpdate) -> ApiResult<Value> {
    let owned = own_section(conn, user, a.id)?;
    conn.execute(
        "UPDATE note_sections SET name = ?1, color = ?2, icon = ?3, updated_at = datetime('now') WHERE id = ?4",
        params![clean_name(&a.name)?, clean_color(&a.color), a.icon.chars().take(8).collect::<String>(), a.id],
    )?;
    changed(state, conn, a.id, owned.campaign, None)?;
    section(conn, user, a.id)
}

pub fn section_delete(state: &AppState, conn: &Connection, user: &User, id: i64) -> ApiResult<Value> {
    let owned = own_section(conn, user, id)?;
    let had = recipients(conn, id)?;
    let images = images_in(conn, "s.id = ?1", id)?;
    conn.execute("DELETE FROM note_sections WHERE id = ?1", [id])?;
    for (img, owner) in images {
        delete_unused_images(conn, &[img], owner)?;
    }
    send(state, had, json!({ "type": "notebook", "sectionId": id, "campaignId": owned.campaign, "shared": false }));
    Ok(Value::Null)
}

#[derive(Deserialize)]
pub struct Order {
    ids: Vec<i64>,
}

/// Puts your sections in this order (tabs dragged around).
pub fn sections_reorder(conn: &Connection, user: &User, a: Order) -> ApiResult<Value> {
    for (i, id) in a.ids.iter().enumerate() {
        own_section(conn, user, *id)?;
        conn.execute("UPDATE note_sections SET position = ?1 WHERE id = ?2", params![i as i64, id])?;
    }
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

pub fn section_share(state: &AppState, conn: &Connection, user: &User, a: ShareArgs) -> ApiResult<Value> {
    let owned = own_section(conn, user, a.id)?;
    let Some(campaign) = owned.campaign else {
        return Err(ApiError::new(422, "Put this character in a campaign to share its notes"));
    };
    let in_campaign = members(conn, campaign)?;
    if a.user_ids.iter().any(|u| !in_campaign.contains(u)) {
        return Err(ApiError::new(422, "Everyone you share with has to be in this campaign"));
    }
    let before = recipients(conn, a.id)?;
    conn.execute("UPDATE note_sections SET share_all = ?1 WHERE id = ?2", params![a.all, a.id])?;
    conn.execute("DELETE FROM section_shares WHERE section_id = ?1", [a.id])?;
    for u in a.user_ids.iter().filter(|&&u| u != user.id) {
        conn.execute("INSERT OR IGNORE INTO section_shares (section_id, user_id) VALUES (?1, ?2)", params![a.id, u])?;
    }
    let after = recipients(conn, a.id)?;
    let added: Vec<i64> = after.difference(&before).copied().collect();
    // Shared again after being taken away: everything in it is new to them again.
    for u in &added {
        conn.execute(
            "DELETE FROM page_reads WHERE user_id = ?1 AND page_id IN (SELECT id FROM note_pages WHERE section_id = ?2)",
            params![u, a.id],
        )?;
    }
    let pages: i64 = conn.query_row("SELECT count(*) FROM note_pages WHERE section_id = ?1", [a.id], |r| r.get(0))?;
    let first_image: Option<i64> = conn
        .query_row(
            "SELECT j.value FROM note_pages p, json_each(p.images) j WHERE p.section_id = ?1 ORDER BY p.position, p.id LIMIT 1",
            [a.id],
            |r| r.get(0),
        )
        .optional()?;
    send(
        state,
        added.iter().copied(),
        json!({
            "type": "notebook", "sectionId": a.id, "campaignId": campaign, "shared": true,
            "title": owned.name, "by": user.username, "pages": pages, "imageId": first_image,
        }),
    );
    let others: Vec<i64> = before.union(&after).filter(|u| !added.contains(u)).copied().collect();
    send(state, others, json!({ "type": "notebook", "sectionId": a.id, "campaignId": campaign, "shared": false }));
    section(conn, user, a.id)
}

/// A whole page, if you can see its section.
pub fn page_get(conn: &Connection, user: &User, id: i64) -> ApiResult<Value> {
    check_id(id)?;
    let sql = format!(
        "SELECT json_object('id', p.id, 'sectionId', p.section_id, 'title', p.title, 'content', json(p.content),
            'indent', p.indent, 'createdAt', p.created_at, 'updatedAt', p.updated_at, 'authorName', u.username,
            'mine', json(CASE WHEN s.author_id = ?1 THEN 'true' ELSE 'false' END))
         FROM note_pages p JOIN note_sections s ON s.id = p.section_id LEFT JOIN users u ON u.id = s.author_id
         WHERE p.id = ?2 AND {}",
        section_visible_sql()
    );
    query_one(conn, &sql, params![user.id, id])?.ok_or_else(|| ApiError::not_found("Page not found"))
}

fn page_summary(conn: &Connection, user: &User, id: i64) -> ApiResult<Value> {
    let sql = format!(
        "SELECT {} FROM note_pages p JOIN note_sections s ON s.id = p.section_id WHERE p.id = ?2",
        page_summary_json()
    );
    query_one(conn, &sql, params![user.id, id])?.ok_or_else(|| ApiError::not_found("Page not found"))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageCreate {
    section_id: i64,
    #[serde(default)]
    title: String,
    content: Option<Value>,
    /// Put it right after this page (and at its indent); default: at the end.
    after_id: Option<i64>,
}

pub fn page_create(state: &AppState, conn: &Connection, user: &User, a: PageCreate) -> ApiResult<Value> {
    let owned = own_section(conn, user, a.section_id)?;
    let content = a.content.unwrap_or_else(|| json!({ "type": "doc", "content": [{ "type": "paragraph" }] }));
    let content_text = check_content(&content)?;
    let (text, images) = digest(&content);
    check_images(conn, user, &images, &[])?;
    let title: String = a.title.trim().chars().take(MAX_NAME).collect();
    let (position, indent) = match a.after_id {
        Some(after) => {
            let row: Option<(i64, i64)> = conn
                .query_row("SELECT position, indent FROM note_pages WHERE id = ?1 AND section_id = ?2", params![after, a.section_id], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .optional()?;
            let (pos, indent) = row.ok_or_else(|| ApiError::not_found("Page not found"))?;
            conn.execute("UPDATE note_pages SET position = position + 1 WHERE section_id = ?1 AND position > ?2", params![a.section_id, pos])?;
            (pos + 1, indent)
        }
        None => (
            conn.query_row("SELECT COALESCE(max(position), -1) + 1 FROM note_pages WHERE section_id = ?1", [a.section_id], |r| r.get(0))?,
            0,
        ),
    };
    let id: i64 = conn.query_row(
        "INSERT INTO note_pages (section_id, title, content, text, images, position, indent) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id",
        params![a.section_id, title, content_text, text, json!(images).to_string(), position, indent],
        |r| r.get(0),
    )?;
    changed(state, conn, a.section_id, owned.campaign, Some(id))?;
    page_get(conn, user, id)
}

#[derive(Deserialize)]
pub struct PageUpdate {
    id: i64,
    title: String,
    content: Value,
}

pub fn page_update(state: &AppState, conn: &Connection, user: &User, a: PageUpdate) -> ApiResult<Value> {
    let (section_id, before) = own_page(conn, user, a.id)?;
    let owned = own_section(conn, user, section_id)?;
    let content_text = check_content(&a.content)?;
    let (text, images) = digest(&a.content);
    check_images(conn, user, &images, &before)?;
    let title: String = a.title.trim().chars().take(MAX_NAME).collect();
    // Pictures taken out stay stored until the page is deleted, so Undo can bring them back.
    conn.execute(
        "UPDATE note_pages SET title = ?1, content = ?2, text = ?3, images = ?4, updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
         WHERE id = ?5",
        params![title, content_text, text, json!(images).to_string(), a.id],
    )?;
    changed(state, conn, section_id, owned.campaign, Some(a.id))?;
    page_summary(conn, user, a.id)
}

pub fn page_delete(state: &AppState, conn: &Connection, user: &User, id: i64) -> ApiResult<Value> {
    let (section_id, images) = own_page(conn, user, id)?;
    let owned = own_section(conn, user, section_id)?;
    conn.execute("DELETE FROM note_pages WHERE id = ?1", [id])?;
    delete_unused_images(conn, &images, user.id)?;
    changed(state, conn, section_id, owned.campaign, None)?;
    Ok(Value::Null)
}

#[derive(Deserialize)]
pub struct PagePlace {
    id: i64,
    #[serde(default)]
    indent: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PagesReorder {
    section_id: i64,
    pages: Vec<PagePlace>,
}

/// Puts these pages into the section in this order and at these indents (dragging pages around,
/// moving one into another section, making a subpage).
pub fn pages_reorder(state: &AppState, conn: &Connection, user: &User, a: PagesReorder) -> ApiResult<Value> {
    let owned = own_section(conn, user, a.section_id)?;
    let mut from_sections = BTreeSet::new();
    for (i, p) in a.pages.iter().enumerate() {
        let (from, _) = own_page(conn, user, p.id)?;
        from_sections.insert(from);
        conn.execute(
            "UPDATE note_pages SET section_id = ?1, position = ?2, indent = ?3 WHERE id = ?4",
            params![a.section_id, i as i64, p.indent.clamp(0, MAX_INDENT), p.id],
        )?;
    }
    changed(state, conn, a.section_id, owned.campaign, None)?;
    for from in from_sections.into_iter().filter(|&f| f != a.section_id) {
        let other = own_section(conn, user, from)?;
        changed(state, conn, from, other.campaign, None)?;
    }
    Ok(Value::Null)
}

/// Marks a page as opened (now).
pub fn page_read(conn: &Connection, user: &User, id: i64) -> ApiResult<Value> {
    page_get(conn, user, id)?; // must be visible
    conn.execute(
        "INSERT INTO page_reads (page_id, user_id, read_at) VALUES (?1, ?2, strftime('%Y-%m-%d %H:%M:%f', 'now'))
         ON CONFLICT (page_id, user_id) DO UPDATE SET read_at = excluded.read_at",
        params![id, user.id],
    )?;
    Ok(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn digest_finds_text_and_pictures() {
        let doc = json!({ "type": "doc", "content": [
            { "type": "heading", "attrs": { "level": 1 }, "content": [{ "type": "text", "text": "Barovia" }] },
            { "type": "paragraph", "content": [
                { "type": "text", "text": "The village" }, { "type": "hardBreak" }, { "type": "text", "text": "is grim" },
            ]},
            { "type": "noteImage", "attrs": { "id": 7, "width": 300 } },
            { "type": "taskList", "content": [{ "type": "taskItem", "attrs": { "checked": false }, "content": [
                { "type": "paragraph", "content": [{ "type": "text", "text": "Find Ireena" }] },
            ]}]},
            { "type": "noteImage", "attrs": { "id": 7 } },
        ]});
        let (text, images) = digest(&doc);
        assert_eq!(text, "Barovia\nThe village\nis grim\nFind Ireena");
        assert_eq!(images, vec![7]);
    }
}
