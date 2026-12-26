#![cfg_attr(
  all(not(debug_assertions), target_os = "windows"),
  windows_subsystem = "windows"
)]

use tauri::Manager;
use tauri_plugin_window_state::StateFlags;

fn main() {
  tauri::Builder::default()
    .setup(|app| {
      let window = app.get_webview_window("main").unwrap();
      // The app draws its own bar on Windows. macOS keeps its window and its buttons.
      if cfg!(target_os = "windows") {
        window.set_decorations(false)?;
      }
      // Hide window until frontend signals ready — prevents white flash on Windows WebView2 bootstrap
      #[cfg(target_os = "windows")]
      window.hide()?;
      Ok(())
    })
    // Older versions stored a window without decorations on macOS. Restoring that would
    // take the window buttons away.
    .plugin(
      tauri_plugin_window_state::Builder::new()
        .with_state_flags(StateFlags::all() & !StateFlags::DECORATIONS)
        .build(),
    )
    .plugin(tauri_plugin_opener::init())
    .plugin(tauri_plugin_notification::init())
    .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![""])
        ))
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
