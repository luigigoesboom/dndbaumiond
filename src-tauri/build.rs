// Builds the app. The content baking is shared with the server crate (server/build.rs).
include!("content_build.rs");

fn main() {
    bake_content();
    tauri_build::build()
}
