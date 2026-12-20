mod fs;
mod git;
mod keychain;
mod lock;
mod window;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // 自动更新：检查/下载/验签由 updater 负责，装完重启由 process 负责
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(fs::WatchState::default())
        .manage(lock::LockState::default())
        // Release on window destroy so a second window or a page reload does not wait for process
        // exit. Process crashes are handled by the OS dropping the file handle anyway.
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                let owner = window.label().to_string();
                let state = window.app_handle().state::<lock::LockState>();
                lock::release_all_in(&state, &owner);
            }
        })
        .invoke_handler(tauri::generate_handler![
            fs::fs_default_root,
            fs::fs_ensure_dir,
            fs::fs_list_markdown,
            fs::fs_read_markdown,
            fs::fs_write_markdown,
            fs::fs_trash_markdown,
            fs::fs_trash_folder,
            fs::fs_rename_markdown,
            fs::fs_watch_start,
            fs::fs_watch_stop,
            fs::fs_reveal,
            lock::fs_lock_acquire,
            lock::fs_lock_release,
            lock::fs_lock_renew,
            lock::fs_lock_release_all,
            fs::export_write_text,
            fs::export_write_bytes,
            fs::export_print,
            fs::fs_write_asset,
            fs::fs_read_asset,
            fs::fs_read_image,
            fs::fs_list_assets,
            fs::fs_trash_asset,
            window::window_new,
            window::window_toggle_always_on_top,
            window::window_is_always_on_top,
            window::window_open_devtools,
            window::window_set_zoom,
            git::git_status,
            git::git_read,
            git::git_write,
            git::git_list,
            git::git_remove,
            git::git_commit,
            git::git_push,
            git::git_pull,
            keychain::keychain_get,
            keychain::keychain_set,
            keychain::keychain_delete,
        ])
        .run(tauri::generate_context!())
        .expect("error while running vellink");
}
