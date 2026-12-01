// Bakes ../content into the server binary, exactly like the desktop app does.
include!("../src-tauri/content_build.rs");

fn main() {
    bake_content();
}
