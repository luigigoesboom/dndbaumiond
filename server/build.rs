// Bakes ../content into the server binary, exactly like the desktop app does, plus ../dist (the
// web client from `npm run build:web`) so the server can hand it to browsers. Without a dist/
// folder the server still builds; it just has no web client.
include!("../src-tauri/content_build.rs");

fn main() {
    bake_content();
    bake_dir("dist", "web.rs", "The web client: (path under dist/, file bytes).");
}
