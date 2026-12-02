//! The web client: the same app as the exe, built by `npm run build:web` into dist/ and baked into
//! the binary (build.rs), so a deploy ships server and web client together. GET / is the app;
//! everything else under / is its files. The app routes with #hashes, so there's no fallback page.
//! GET /download/DnD-Baumiond.exe is the Windows app and /download/DnD-Baumiond.apk the Android app,
//! which their workflows copy into the downloads folder next to the database (so the links work
//! even with a private repo).

use std::path::PathBuf;
use std::sync::OnceLock;

use axum::extract::Path;
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};

mod files {
    include!(concat!(env!("OUT_DIR"), "/web.rs"));
}

pub fn available() -> bool {
    !files::FILES.is_empty()
}

fn mime(path: &str) -> &'static str {
    match path.rsplit_once('.').map(|(_, ext)| ext) {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("ico") => "image/x-icon",
        Some("ttf") => "font/ttf",
        Some("woff2") => "font/woff2",
        _ => "application/octet-stream",
    }
}

fn serve(path: &str) -> Response {
    let Some((_, bytes)) = files::FILES.iter().find(|(p, _)| *p == path) else {
        let msg = if available() { "Not found" } else { "This server was built without the web client (npm run build:web)" };
        return (StatusCode::NOT_FOUND, msg).into_response();
    };
    // Vite puts a content hash in every name under assets/, so those never change.
    let cache = if path.starts_with("assets/") { "public, max-age=31536000, immutable" } else { "no-cache" };
    let mut res = (*bytes).into_response();
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static(mime(path)));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    h.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    res
}

/// Files anyone can download, e.g. the Windows app.
static DOWNLOADS: OnceLock<PathBuf> = OnceLock::new();
/// latest.json / android.json say which build the exe / APK is (the apps' updaters check them).
const DOWNLOADABLE: &[&str] = &["DnD-Baumiond.exe", "latest.json", "DnD-Baumiond.apk", "android.json"];

pub fn set_download_dir(dir: PathBuf) {
    let _ = DOWNLOADS.set(dir);
}

pub async fn download(Path(name): Path<String>) -> Response {
    // Only the files on the list: nothing else on the disk can be asked for.
    let (Some(dir), true) = (DOWNLOADS.get(), DOWNLOADABLE.contains(&name.as_str())) else {
        return (StatusCode::NOT_FOUND, "Not found").into_response();
    };
    let file = dir.join(&name);
    match tokio::task::spawn_blocking(move || std::fs::read(file)).await {
        Ok(Ok(bytes)) => {
            let mut res = bytes.into_response();
            let h = res.headers_mut();
            h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
            h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
            if name.ends_with(".json") {
                h.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json"));
                // The app's updater fetches it from tauri.localhost / the Vite dev server.
                h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
            } else {
                let kind = if name.ends_with(".apk") { "application/vnd.android.package-archive" } else { "application/octet-stream" };
                h.insert(header::CONTENT_TYPE, HeaderValue::from_static(kind));
                h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
                if let Ok(v) = HeaderValue::from_str(&format!("attachment; filename=\"{name}\"")) {
                    h.insert(header::CONTENT_DISPOSITION, v);
                }
            }
            res
        }
        _ => (StatusCode::NOT_FOUND, "That app hasn't been published to this server yet").into_response(),
    }
}

/// GET /api/version: which build everything is, for the Versions panel (src/Versions.tsx). The
/// server's own build is stamped in by the deploy workflow (DND_BUILD / DND_BUILD_DATE, unset in
/// local builds); the apps' are the announcements their release workflows put next to them.
pub async fn version() -> Response {
    let read = |name: &'static str| async move {
        let file = DOWNLOADS.get()?.join(name);
        let bytes = tokio::task::spawn_blocking(move || std::fs::read(file)).await.ok()?.ok()?;
        serde_json::from_slice::<serde_json::Value>(&bytes).ok()
    };
    let body = serde_json::json!({
        "server": { "build": option_env!("DND_BUILD").unwrap_or(""), "date": option_env!("DND_BUILD_DATE").unwrap_or("") },
        "windows": read("latest.json").await,
        "android": read("android.json").await,
    });
    let mut res = axum::Json(body).into_response();
    let h = res.headers_mut();
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    // The exe asks from tauri.localhost.
    h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    res
}

pub async fn index() -> Response {
    serve("index.html")
}

pub async fn file(Path(path): Path<String>) -> Response {
    serve(&path)
}

#[cfg(test)]
mod tests {
    #[tokio::test]
    async fn downloads_only_the_listed_files() {
        use axum::extract::Path;
        let dir = std::env::temp_dir().join(format!("dnd-downloads-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("DnD-Baumiond.exe"), b"MZ").unwrap();
        std::fs::write(dir.join("secret.txt"), b"no").unwrap();
        super::set_download_dir(dir.clone());
        let ok = super::download(Path("DnD-Baumiond.exe".into())).await;
        assert_eq!(ok.status(), 200);
        assert!(ok.headers()["content-disposition"].to_str().unwrap().contains("DnD-Baumiond.exe"));
        assert_eq!(super::download(Path("secret.txt".into())).await.status(), 404);
        std::fs::write(dir.join("latest.json"), br#"{"build":"abc"}"#).unwrap();
        let latest = super::download(Path("latest.json".into())).await;
        assert_eq!(latest.status(), 200);
        assert_eq!(latest.headers()["content-type"], "application/json");
        assert_eq!(latest.headers()["access-control-allow-origin"], "*");
        assert_eq!(super::download(Path("../dnd.sqlite".into())).await.status(), 404);
        // The Versions panel gets the announcements; a missing one is null.
        let res = super::version().await;
        let body = axum::body::to_bytes(res.into_body(), 1 << 16).await.unwrap();
        let v: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(v["windows"]["build"], "abc");
        assert!(v["android"].is_null());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn types() {
        assert_eq!(super::mime("assets/index-abc.js"), "text/javascript; charset=utf-8");
        assert_eq!(super::mime("fonts/Barlow.ttf"), "font/ttf");
        assert_eq!(super::mime("noext"), "application/octet-stream");
    }
}
