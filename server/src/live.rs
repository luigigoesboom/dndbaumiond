//! Live updates over a WebSocket (/api/live): shared rolls, saved characters, campaign changes.
//!
//! The client sends `{"token": "..."}` as its first message (keeps the token out of URLs and
//! proxy logs). Each event is addressed to a list of user ids worked out when it's sent, so a
//! player who leaves a campaign stops getting its events at once.

use std::sync::Arc;
use std::time::Duration;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::response::Response;
use serde_json::Value;
use tokio::sync::broadcast::error::RecvError;

use crate::{auth, AppState};

#[derive(Debug)]
pub struct Event {
    pub users: Vec<i64>,
    pub payload: String,
}

pub async fn handle(State(state): State<Arc<AppState>>, ws: WebSocketUpgrade) -> Response {
    ws.on_upgrade(move |socket| run(state, socket))
}

async fn authenticate(state: &Arc<AppState>, socket: &mut WebSocket) -> Option<i64> {
    let first = tokio::time::timeout(Duration::from_secs(10), socket.recv()).await.ok()??.ok()?;
    let Message::Text(text) = first else { return None };
    let token = serde_json::from_str::<Value>(&text).ok()?.get("token")?.as_str()?.to_string();
    let state = state.clone();
    let user = tokio::task::spawn_blocking(move || auth::session_user(&state.conn(), &token).ok().flatten())
        .await
        .ok()??;
    Some(user.id)
}

async fn run(state: Arc<AppState>, mut socket: WebSocket) {
    let Some(user_id) = authenticate(&state, &mut socket).await else {
        let _ = socket.send(Message::Text(r#"{"type":"unauthorized"}"#.into())).await;
        return;
    };
    let mut events = state.live.subscribe();
    if socket.send(Message::Text(r#"{"type":"ready"}"#.into())).await.is_err() {
        return;
    }
    let mut ping = tokio::time::interval(Duration::from_secs(30));
    loop {
        tokio::select! {
            event = events.recv() => match event {
                Ok(e) if e.users.contains(&user_id) => {
                    if socket.send(Message::Text(e.payload.clone().into())).await.is_err() {
                        break;
                    }
                }
                Ok(_) => {}
                // Fell behind: tell the client to refetch instead of guessing what it missed.
                Err(RecvError::Lagged(_)) => {
                    if socket.send(Message::Text(r#"{"type":"refresh"}"#.into())).await.is_err() {
                        break;
                    }
                }
                Err(RecvError::Closed) => break,
            },
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                Some(Ok(_)) => {}
            },
            // Keeps proxies from closing an idle connection.
            _ = ping.tick() => {
                if socket.send(Message::Ping(Vec::new().into())).await.is_err() {
                    break;
                }
            }
        }
    }
}
