//! DnD Baumiond server: one SQLite database shared by everyone's desktop app.
//!
//! Two clients: the desktop exe, and the same app in a browser (web.rs serves it from /).
//! - POST /api/rpc/{command}  commands, see rpc.rs
//! - GET  /api/live           WebSocket for live updates, see live.rs
//! - GET  /api/health         "ok", for checking the server is up
//! - GET  /                   the web client
//!
//! Settings (environment variables):
//! - DND_DB_PATH  database file (default ./data/dnd.sqlite). A desktop dnd.sqlite can be copied
//!                here as-is; the first account to sign up then owns everything in it.
//! - DND_ADDR     listen address (default 0.0.0.0:8787)
//! - DND_PASSWORD one password the whole table shares (optional). Without it, anyone who
//!                reaches the server can play.
//!
//! Players log in with their name and a short PIN (see auth.rs). On the open internet, serve it over
//! HTTPS (e.g. a Cloudflare Tunnel) and set a long DND_PASSWORD: the PINs alone are too short to keep
//! strangers out.

#[allow(dead_code)]
#[path = "../../src-tauri/src/db.rs"]
mod db;
#[allow(dead_code)]
#[path = "../../src-tauri/src/seed.rs"]
mod seed;
#[path = "../../src-tauri/src/srd.rs"]
mod srd;

mod admin;
mod ai;
mod auth;
mod error;
mod live;
mod notes;
mod party;
mod rpc;
mod web;

use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};

use axum::extract::DefaultBodyLimit;
use axum::http::{header, Method};
use axum::routing::{get, post};
use axum::Router;
use rusqlite::Connection;
use tokio::sync::broadcast;
use tower_http::compression::CompressionLayer;
use tower_http::cors::{Any, CorsLayer};

pub struct AppState {
    db: Mutex<Connection>,
    pub live: broadcast::Sender<Arc<live::Event>>,
    /// The shared table password (DND_PASSWORD); None = no password.
    pub password: Option<String>,
    /// Slows down wrong PINs and table passwords (see auth.rs).
    pub throttle: auth::Throttle,
    /// Screenshot reads in progress (see ai.rs).
    pub ai_jobs: ai::Jobs,
}

impl AppState {
    pub fn new(conn: Connection) -> Self {
        let (live, _) = broadcast::channel(256);
        Self { db: Mutex::new(conn), live, password: None, throttle: auth::Throttle::default(), ai_jobs: ai::Jobs::default() }
    }
    pub fn conn(&self) -> MutexGuard<'_, Connection> {
        // A panic mid-query can't leave SQLite inconsistent, so a poisoned lock is still usable.
        self.db.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Folds the write-ahead log back into the database file, so copying just dnd.sqlite is a full backup.
fn checkpoint(conn: &Connection) {
    if let Err(e) = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);") {
        eprintln!("[db] checkpoint failed: {e}");
    }
}

/// Ctrl+C, or SIGTERM from systemd / `docker stop`.
async fn shutdown() {
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("SIGTERM handler");
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = term.recv() => {}
        }
    }
    #[cfg(not(unix))]
    let _ = tokio::signal::ctrl_c().await;
    eprintln!("[server] shutting down");
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::var_os("DND_DB_PATH").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("data/dnd.sqlite"));
    if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
        std::fs::create_dir_all(dir)?;
    }
    // Downloads (the Windows app) live next to the database.
    web::set_download_dir(path.parent().filter(|d| !d.as_os_str().is_empty()).map(|d| d.join("downloads")).unwrap_or_else(|| PathBuf::from("downloads")));
    eprintln!("[db] {}", path.display());
    let mut conn = db::open(&path)?;
    checkpoint(&conn);
    match seed::seed(&mut conn) {
        Ok(r) => eprintln!("[content] added {:?} updated {:?} adopted {:?}", r.added, r.updated, r.adopted),
        Err(e) => eprintln!("[content] couldn't add built-in content: {e}"),
    }
    let mut state = AppState::new(conn);
    state.password = std::env::var("DND_PASSWORD").ok().filter(|p| !p.is_empty());
    eprintln!("[server] table password {}", if state.password.is_some() { "on" } else { "off (anyone who reaches it can play)" });
    let state = Arc::new(state);

    // The exe's page comes from tauri.localhost (or the Vite dev server), so the API has to
    // allow other origins. Safe here: logins are bearer tokens, never cookies.
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods([Method::GET, Method::POST])
        .allow_headers([header::CONTENT_TYPE, header::AUTHORIZATION]);

    let app = Router::new()
        .route("/api/rpc/{command}", post(rpc::handle))
        .route("/api/live", get(live::handle))
        .route("/api/health", get(|| async { "ok" }))
        .route("/api/version", get(web::version))
        .route("/download/{name}", get(web::download))
        .route("/", get(web::index))
        .route("/{*path}", get(web::file))
        // Pictures arrive as data: URLs (rpc.rs caps them at 25 MB).
        .layer(DefaultBodyLimit::max(32 * 1024 * 1024))
        .layer(CompressionLayer::new())
        .layer(cors)
        .with_state(state.clone());

    eprintln!("[server] web client {}", if web::available() { "on" } else { "not built in" });
    let addr = std::env::var("DND_ADDR").unwrap_or_else(|_| "0.0.0.0:8787".into());
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    eprintln!("[server] listening on http://{addr}");
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown())
        .await?;
    checkpoint(&state.conn());
    Ok(())
}
