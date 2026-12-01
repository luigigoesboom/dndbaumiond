//! The web client: the same app as the exe, built by `npm run build:web` into dist/ and baked into
//! the binary (build.rs), so a deploy ships server and web client together. GET / is the app;
//! everything else under / is its files. The app routes with #hashes, so there's no fallback page.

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

pub async fn index() -> Response {
    serve("index.html")
}

pub async fn file(Path(path): Path<String>) -> Response {
    serve(&path)
}

#[cfg(test)]
mod tests {
    #[test]
    fn types() {
        assert_eq!(super::mime("assets/index-abc.js"), "text/javascript; charset=utf-8");
        assert_eq!(super::mime("fonts/Barlow.ttf"), "font/ttf");
        assert_eq!(super::mime("noext"), "application/octet-stream");
    }
}
