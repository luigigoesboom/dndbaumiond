// Bakes every file under ../content (classes, spell collections, Class info pages) into the
// executable: OUT_DIR/content.rs lists them as (relative path, bytes) pairs. Included by both
// src-tauri/build.rs and server/build.rs.
use std::{env, fs, path::Path};

fn collect(dir: &Path, root: &Path, out: &mut Vec<(String, String)>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    let mut entries: Vec<_> = entries.flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let path = entry.path();
        if path.is_dir() {
            collect(&path, root, out);
        } else {
            let rel = path.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
            let abs = fs::canonicalize(&path).unwrap().to_string_lossy().into_owned();
            out.push((rel, abs));
        }
    }
}

pub fn bake_content() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("content");
    println!("cargo:rerun-if-changed={}", root.display());
    let mut files = Vec::new();
    collect(&root, &root, &mut files);
    for (_, abs) in &files {
        println!("cargo:rerun-if-changed={abs}");
    }
    let body: String = files
        .iter()
        .map(|(rel, abs)| format!("    ({rel:?}, include_bytes!({abs:?})),\n"))
        .collect();
    let code = format!("/// Built-in content: (path under content/, file bytes).\npub static FILES: &[(&str, &[u8])] = &[\n{body}];\n");
    fs::write(Path::new(&env::var("OUT_DIR").unwrap()).join("content.rs"), code).unwrap();
}
