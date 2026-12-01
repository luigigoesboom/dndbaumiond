//! The DM's party screen and the initiative tracker.
//!
//! - `party_get`: every character in a campaign, whole (any member may look; members can already
//!   open each other's sheets read-only). The app works out HP, AC, passives… from the data.
//! - Initiative: one tracker per campaign, stored as JSON on the campaign. Only its DMs change it;
//!   everyone in the campaign sees it live. Entries the DM marks `hidden` (an ambush still behind
//!   the door) are left out for players, and their turn shows as "hidden".

use serde_json::{json, Value};

use crate::auth::User;
use crate::error::{ApiError, ApiResult};
use crate::rpc::{check_id, members, query_json, role};
use crate::AppState;
use rusqlite::{params, Connection, OptionalExtension};

const MAX_TRACKER: usize = 64 * 1024;
const MAX_ENTRIES: usize = 100;

fn member_role(conn: &Connection, user: &User, campaign: i64) -> ApiResult<String> {
    check_id(campaign)?;
    role(conn, user.id, campaign)?.ok_or_else(|| ApiError::not_found("Campaign not found"))
}

/// Every character in the campaign, with its owner's name.
pub fn party(conn: &Connection, user: &User, campaign: i64) -> ApiResult<Value> {
    member_role(conn, user, campaign)?;
    let rows = query_json(
        conn,
        "SELECT json_object('id', c.id, 'ownerId', c.owner_id, 'ownerName', u.username, 'version', c.version,
                'updatedAt', c.updated_at, 'data', json(c.data))
         FROM characters c LEFT JOIN users u ON u.id = c.owner_id
         WHERE c.campaign_id = ?1 ORDER BY c.data ->> '$.name' COLLATE NOCASE",
        [campaign],
    )?;
    Ok(Value::Array(rows))
}

/// What a player may see of the tracker: no hidden entries, and a hidden turn stays hidden.
fn for_player(mut state: Value) -> Value {
    let hidden: Vec<Value> = state["entries"]
        .as_array()
        .map(|e| e.iter().filter(|x| x["hidden"] == true).map(|x| x["id"].clone()).collect())
        .unwrap_or_default();
    if let Some(entries) = state["entries"].as_array_mut() {
        entries.retain(|x| x["hidden"] != true);
    }
    if hidden.contains(&state["turnId"]) {
        state["turnId"] = json!("hidden");
    }
    state
}

pub fn initiative_get(conn: &Connection, user: &User, campaign: i64) -> ApiResult<Value> {
    let role = member_role(conn, user, campaign)?;
    let raw: Option<String> = conn
        .query_row("SELECT initiative FROM campaigns WHERE id = ?1", [campaign], |r| r.get(0))
        .optional()?
        .flatten();
    let state = raw.and_then(|s| serde_json::from_str::<Value>(&s).ok()).unwrap_or(Value::Null);
    if state.is_null() {
        return Ok(Value::Null);
    }
    Ok(if role == "dm" { state } else { for_player(state) })
}

pub fn initiative_set(state: &AppState, conn: &Connection, user: &User, campaign: i64, tracker: Value) -> ApiResult<Value> {
    if member_role(conn, user, campaign)? != "dm" {
        return Err(ApiError::forbidden("Only the campaign's DM runs initiative"));
    }
    let text = if tracker.is_null() {
        None
    } else {
        if !tracker.is_object() || !tracker["entries"].is_array() {
            return Err(ApiError::bad_request("The tracker needs a list of entries"));
        }
        if tracker["entries"].as_array().map_or(0, Vec::len) > MAX_ENTRIES {
            return Err(ApiError::new(422, format!("At most {MAX_ENTRIES} combatants")));
        }
        let s = tracker.to_string();
        if s.len() > MAX_TRACKER {
            return Err(ApiError::new(422, "The tracker is too big"));
        }
        Some(s)
    };
    conn.execute("UPDATE campaigns SET initiative = ?1 WHERE id = ?2", params![text, campaign])?;
    let users = members(conn, campaign)?;
    let _ = state.live.send(std::sync::Arc::new(crate::live::Event {
        users,
        payload: json!({ "type": "initiative", "campaignId": campaign }).to_string(),
    }));
    Ok(tracker)
}

/// A player enters their own character's initiative roll (only while it has none).
pub fn initiative_roll(state: &AppState, conn: &Connection, user: &User, campaign: i64, character: i64, value: i64) -> ApiResult<Value> {
    member_role(conn, user, campaign)?;
    let owner: Option<Option<i64>> = conn
        .query_row("SELECT owner_id FROM characters WHERE id = ?1 AND campaign_id = ?2", params![character, campaign], |r| r.get(0))
        .optional()?;
    if owner != Some(Some(user.id)) {
        return Err(ApiError::forbidden("You can only roll for your own character"));
    }
    let raw: Option<String> = conn.query_row("SELECT initiative FROM campaigns WHERE id = ?1", [campaign], |r| r.get(0)).optional()?.flatten();
    let mut tracker = raw.and_then(|s| serde_json::from_str::<Value>(&s).ok()).ok_or_else(|| ApiError::new(422, "No combat is running"))?;
    let entry = tracker["entries"]
        .as_array_mut()
        .and_then(|e| e.iter_mut().find(|x| x["characterId"] == json!(character)))
        .ok_or_else(|| ApiError::new(422, "Your character isn't in this fight"))?;
    if !entry["init"].is_null() {
        return Err(ApiError::new(422, "You already have an initiative; ask the DM to change it"));
    }
    entry["init"] = json!(value.clamp(-10, 60));
    conn.execute("UPDATE campaigns SET initiative = ?1 WHERE id = ?2", params![tracker.to_string(), campaign])?;
    let users = members(conn, campaign)?;
    let _ = state.live.send(std::sync::Arc::new(crate::live::Event {
        users,
        payload: json!({ "type": "initiative", "campaignId": campaign }).to_string(),
    }));
    Ok(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn players_dont_see_hidden_monsters() {
        let state = json!({ "round": 1, "turnId": "m2", "entries": [
            { "id": "a", "name": "Ana", "init": 15 },
            { "id": "m2", "name": "Ogre", "init": 12, "hidden": true },
        ]});
        let seen = for_player(state);
        assert_eq!(seen["entries"].as_array().unwrap().len(), 1);
        assert_eq!(seen["turnId"], "hidden");
    }
}
