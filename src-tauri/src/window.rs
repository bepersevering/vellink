//! Window-management commands for the desktop shell.
//!
//! The web build has no Tauri runtime, so the frontend calls these through the dynamic-import
//! bridge and treats every failure as "feature unavailable" rather than crashing the app.
//! Each command applies to the *calling* window: a second editor window gets its own state.

use tauri::{WebviewWindow, WebviewWindowBuilder};

/// Accepted zoom range. Beyond 2x text wraps into unreadable slivers; below 0.5 it is illegible.
const MIN_ZOOM: f64 = 0.5;
const MAX_ZOOM: f64 = 2.0;

fn clamp_zoom(value: f64) -> f64 {
    if !value.is_finite() {
        return 1.0;
    }
    value.clamp(MIN_ZOOM, MAX_ZOOM)
}

/// Open another editor window. Labels must be unique, hence the monotonically increasing suffix.
#[tauri::command]
pub fn window_new(handle: tauri::AppHandle) -> Result<(), String> {
    use std::sync::atomic::{AtomicUsize, Ordering};
    static NEXT: AtomicUsize = AtomicUsize::new(1);
    let index = NEXT.fetch_add(1, Ordering::Relaxed);
    let label = format!("editor-{}", index);
    WebviewWindowBuilder::new(&handle, &label, tauri::WebviewUrl::App("index.html".into()))
        .title("Vellink")
        .build()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

/// Toggle "always on top"; returns the resulting state so the menu checkbox stays in sync.
#[tauri::command]
pub fn window_toggle_always_on_top(window: WebviewWindow) -> Result<bool, String> {
    let next = !window.is_always_on_top().map_err(|e| e.to_string())?;
    window
        .set_always_on_top(next)
        .map_err(|e| e.to_string())?;
    Ok(next)
}

#[tauri::command]
pub fn window_is_always_on_top(window: WebviewWindow) -> Result<bool, String> {
    window.is_always_on_top().map_err(|e| e.to_string())
}

/// Developer tools are useful for diagnosing plugin/renderer issues; debug builds already have
/// them, but an explicit command makes the setting reachable in packaged builds too.
#[tauri::command]
pub fn window_open_devtools(window: WebviewWindow) {
    window.open_devtools();
}

/// Set the WebView zoom factor (1.0 = actual size). Values are clamped to 0.5..2.
#[tauri::command]
pub fn window_set_zoom(window: WebviewWindow, scale: f64) -> Result<f64, String> {
    let zoom = clamp_zoom(scale);
    window.set_zoom(zoom).map_err(|e| e.to_string())?;
    Ok(zoom)
}

#[cfg(test)]
mod tests {
    use super::clamp_zoom;

    #[test]
    fn zoom_is_clamped_and_finite() {
        assert_eq!(clamp_zoom(0.1), 0.5);
        assert_eq!(clamp_zoom(9.0), 2.0);
        assert_eq!(clamp_zoom(1.25), 1.25);
        assert_eq!(clamp_zoom(f64::NAN), 1.0);
    }
}
