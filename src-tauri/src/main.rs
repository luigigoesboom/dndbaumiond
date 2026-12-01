// No console window in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod db;
mod seed;
mod srd;

use std::{path::PathBuf, sync::Mutex, thread, time::Duration};

use tauri::{Emitter, Manager, WindowEvent};

/// How long the page gets to flush unsaved edits before the window closes anyway.
const CLOSE_GRACE: Duration = Duration::from_secs(3);

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            // Left over from an update (commands::install_update): the previous version's file.
            if let Ok(exe) = std::env::current_exe() {
                let old = exe.with_extension("old");
                if old.exists() {
                    // The old process may take a moment to quit and let go of its file.
                    thread::spawn(move || {
                        for _ in 0..10 {
                            if std::fs::remove_file(&old).is_ok() || !old.exists() {
                                break;
                            }
                            thread::sleep(Duration::from_secs(1));
                        }
                    });
                }
            }
            // DND_DB_PATH overrides the location (handy for testing against a scratch copy).
            let path = match std::env::var_os("DND_DB_PATH") {
                Some(p) => PathBuf::from(p),
                None => {
                    let dir = app.path().app_data_dir()?;
                    std::fs::create_dir_all(&dir)?;
                    dir.join("dnd.sqlite")
                }
            };
            eprintln!("[db] {}", path.display());
            let mut conn = db::open(&path)?;
            // Fold in anything left in the write-ahead log from a previous run.
            commands::checkpoint(&conn);
            // Built-in classes, spells and Class info (content/ in the repo).
            match seed::seed(&mut conn) {
                Ok(r) => eprintln!("[content] added {:?} updated {:?} adopted {:?}", r.added, r.updated, r.adopted),
                Err(e) => eprintln!("[content] couldn't add built-in content: {e}"),
            }
            app.manage(commands::Db(Mutex::new(conn)));
            Ok(())
        })
        // Close handshake: hold the window, ask the page to flush pending saves; the page
        // calls `close_window` when done. If it never answers, close after a grace period.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.emit("close-requested", ());
                let window = window.clone();
                thread::spawn(move || {
                    thread::sleep(CLOSE_GRACE);
                    if let Some(db) = window.try_state::<commands::Db>() {
                        commands::checkpoint(&db.conn());
                    }
                    let _ = window.destroy();
                });
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::characters_list,
            commands::character_get,
            commands::character_create,
            commands::character_update,
            commands::character_delete,
            commands::library_list,
            commands::library_create,
            commands::library_update,
            commands::library_delete,
            commands::image_save,
            commands::image_get,
            commands::image_delete,
            commands::srd_files,
            commands::close_window,
            commands::save_to_downloads,
            commands::show_in_folder,
            commands::install_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running the app");
}
