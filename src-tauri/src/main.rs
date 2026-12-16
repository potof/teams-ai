#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#[cfg(target_os = "windows")]
fn main() {
    teams_assist::desktop::run()
}
#[cfg(not(target_os = "windows"))]
fn main() {
    eprintln!("The desktop build targets Windows. Use npm run lab on Linux.");
}
