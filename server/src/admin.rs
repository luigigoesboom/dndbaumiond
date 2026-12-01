//! The admin removes a player. Their characters (with those characters' notebooks and pictures)
//! either go to another player or are deleted too. Campaigns they were the only DM of get a new DM
//! (the player taking over their characters if they're in it, else whoever joined first), or are
//! deleted when nobody else is in them. Their logins, campaign notebooks and memberships go with them.

use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::User;
use crate::error::{ApiError, ApiResult};
use crate::notes;
use crate::rpc::{check_id, members};
use crate::AppState;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveArgs {
    user_id: i64,
    /// Give their characters to this player; leave it out to delete the characters.
    transfer_to: Option<i64>,
}

fn ids(conn: &Connection, sql: &str, p: impl rusqlite::Params) -> ApiResult<Vec<i64>> {
    let mut stmt = conn.prepare(sql)?;
    let out = stmt.query_map(p, |r| r.get(0))?.collect::<Result<_, _>>()?;
    Ok(out)
}

pub fn remove_user(state: &AppState, conn: &Connection, admin: &User, a: RemoveArgs) -> ApiResult<Value> {
    if !admin.is_admin {
        return Err(ApiError::forbidden("Only the admin can remove players"));
    }
    check_id(a.user_id)?;
    if a.user_id == admin.id {
        return Err(ApiError::new(422, "You can't remove yourself"));
    }
    let name: String = conn
        .query_row("SELECT username FROM users WHERE id = ?1", [a.user_id], |r| r.get(0))
        .optional()?
        .ok_or_else(|| ApiError::not_found("No such player"))?;
    if let Some(to) = a.transfer_to {
        if to == a.user_id {
            return Err(ApiError::new(422, "Pick someone else to take the characters"));
        }
        conn.query_row("SELECT 1 FROM users WHERE id = ?1", [to], |_| Ok(())).optional()?.ok_or_else(|| ApiError::not_found("No such player to take the characters"))?;
    }

    // Everyone who should hear about it afterwards.
    let campaigns = ids(conn, "SELECT campaign_id FROM campaign_members WHERE user_id = ?1", [a.user_id])?;
    let mut tell: Vec<i64> = Vec::new();
    for &c in &campaigns {
        tell.extend(members(conn, c)?);
    }
    tell.extend(a.transfer_to);

    let tx = conn.unchecked_transaction()?;
    let characters = ids(&tx, "SELECT id FROM characters WHERE owner_id = ?1", [a.user_id])?;
    match a.transfer_to {
        Some(to) => {
            // Characters, their notebooks and their pictures change hands. A character stays in its
            // campaign only if the new owner is in it too.
            tx.execute(
                "UPDATE characters SET owner_id = ?2,
                   campaign_id = CASE WHEN EXISTS (SELECT 1 FROM campaign_members m WHERE m.campaign_id = characters.campaign_id AND m.user_id = ?2)
                                      THEN campaign_id ELSE NULL END
                 WHERE owner_id = ?1",
                params![a.user_id, to],
            )?;
            tx.execute("UPDATE note_sections SET author_id = ?2 WHERE author_id = ?1 AND character_id IS NOT NULL", params![a.user_id, to])?;
            tx.execute("UPDATE images SET owner_id = ?2 WHERE owner_id = ?1", params![a.user_id, to])?;
        }
        None => {
            for &ch in &characters {
                notes::delete_images_of(&tx, "character_id", ch)?;
                tx.execute("DELETE FROM characters WHERE id = ?1", [ch])?;
            }
        }
    }
    // Their own campaign notebooks go; so do their pictures nothing else uses any more.
    let section_ids = ids(&tx, "SELECT id FROM note_sections WHERE author_id = ?1", [a.user_id])?;
    for s in section_ids {
        notes::delete_images_of(&tx, "id", s)?;
    }
    if a.transfer_to.is_none() {
        let owned = ids(&tx, "SELECT id FROM images WHERE owner_id = ?1", [a.user_id])?;
        notes::delete_unused_images(&tx, &owned, a.user_id)?;
    }

    // Campaigns that would be left without a DM.
    let mut deleted_campaigns = Vec::new();
    for &c in &campaigns {
        let dms: i64 = tx.query_row(
            "SELECT count(*) FROM campaign_members WHERE campaign_id = ?1 AND role = 'dm' AND user_id <> ?2",
            params![c, a.user_id],
            |r| r.get(0),
        )?;
        let is_dm: bool = tx.query_row(
            "SELECT role = 'dm' FROM campaign_members WHERE campaign_id = ?1 AND user_id = ?2",
            params![c, a.user_id],
            |r| r.get(0),
        )?;
        if !is_dm || dms > 0 {
            continue;
        }
        let heir: Option<i64> = tx
            .query_row(
                "SELECT user_id FROM campaign_members WHERE campaign_id = ?1 AND user_id <> ?2
                 ORDER BY (user_id = ?3) DESC, joined_at, rowid LIMIT 1",
                params![c, a.user_id, a.transfer_to.unwrap_or(-1)],
                |r| r.get(0),
            )
            .optional()?;
        match heir {
            Some(h) => {
                tx.execute("UPDATE campaign_members SET role = 'dm' WHERE campaign_id = ?1 AND user_id = ?2", params![c, h])?;
            }
            None => {
                notes::delete_images_of(&tx, "campaign_id", c)?;
                tx.execute("DELETE FROM campaigns WHERE id = ?1", [c])?;
                deleted_campaigns.push(c);
            }
        }
    }
    tx.execute("DELETE FROM users WHERE id = ?1", [a.user_id])?;
    tx.commit()?;

    tell.sort_unstable();
    tell.dedup();
    tell.retain(|&u| u != a.user_id);
    let _ = state.live.send(std::sync::Arc::new(crate::live::Event { users: tell, payload: json!({ "type": "refresh" }).to_string() }));
    Ok(json!({
        "removed": name,
        "characters": characters.len(),
        "transferred": a.transfer_to.is_some(),
        "campaignsDeleted": deleted_campaigns.len(),
    }))
}
