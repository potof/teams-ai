mod check;
mod indicator;
mod native;
use crate::{
    ai::Policy,
    engine::Mode,
    minutes,
    model::{Config, Workspace},
    service::Service,
    storage::Store,
};
use anyhow::{ensure, Context, Result};
use native::Native;
use serde_json::{json, Value};
use std::{fs, path::Path, sync::Arc, thread, time::Duration};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::{NewWindowResponse, WebviewBuilder},
    AppHandle, Emitter, EventTarget, Manager, Webview, WebviewUrl, WebviewWindowBuilder,
    WindowEvent, Wry,
};

fn local_ui(url: &url::Url) -> bool {
    matches!(
        (url.scheme(), url.host_str(), url.port()),
        ("http" | "https", Some("tauri.localhost"), None) | ("tauri", Some("localhost"), None)
    ) || cfg!(debug_assertions) && url.origin().ascii_serialization() == "http://127.0.0.1:1420"
}

/// One command only. Neither the Teams child, a Microsoft sign-in popup, nor
/// JavaScript from another origin can ask this app to act as its user.
#[tauri::command]
async fn assist(webview: Webview<Wry>, request: Value) -> Result<Value, String> {
    if webview.label() != "main" || !webview.url().is_ok_and(|url| local_ui(&url)) {
        return Err("操作元を確認できません。".into());
    }
    if request["op"] == "dock_cover" {
        let host = webview.state::<Arc<Native>>().inner().clone();
        let covered = request["covered"] == true;
        return tauri::async_runtime::spawn_blocking(move || host.cover(covered))
            .await
            .map_err(|_| "画面を変更できません。".to_string())?
            .map(|_| Value::Null)
            .map_err(|e| e.to_string());
    }
    if request["op"] == "signin_status" {
        return Ok(webview.state::<Arc<Native>>().signin_status());
    }
    let service = webview.state::<Service>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.call(request).map_err(|e| e.to_string()))
        .await
        .map_err(|_| "処理を完了できません。再起動してください。".to_string())?
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}
fn open_view(app: &AppHandle, target: &str) -> tauri::Result<()> {
    app.emit_to(EventTarget::webview("main"), "assist-open", target)
}
fn tray(app: &AppHandle) -> Result<()> {
    let open = MenuItem::with_id(app, "show", "Teams Assist を開く", true, None::<&str>)?;
    let today = MenuItem::with_id(app, "today", "今日を開く", true, None::<&str>)?;
    let review = MenuItem::with_id(app, "review", "未確認の発言を見る", true, None::<&str>)?;
    let task = MenuItem::with_id(app, "task", "TODO を追加", true, None::<&str>)?;
    let pause = MenuItem::with_id(
        app,
        "pause",
        "自動確認の一時停止 / 再開",
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "exit", "終了", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &today, &review, &task, &pause, &quit])?;
    TrayIconBuilder::with_id("assist")
        .icon(
            app.default_window_icon()
                .context("アイコンがありません。")?
                .clone(),
        )
        .tooltip("Teams Assist")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main(app),
            target @ ("today" | "review" | "task") => {
                show_main(app);
                let _ = open_view(app, target);
            }
            "pause" => {
                let service = app.state::<Service>().inner().clone();
                thread::spawn(move || {
                    let _ = service.call(json!({"op":"toggle_pause"}));
                });
            }
            "exit" => {
                app.state::<Service>().cancel();
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                show_main(tray.app_handle())
            }
        })
        .build(app)?;
    Ok(())
}

fn self_test_disk(root: &Path) -> Result<()> {
    let p = root.join("test.sqlite");
    let mut store = Store::windows(&p)?;
    let mut w = Workspace::default();
    w.config.user = "fixture".into();
    store.save(&w, Some("dummy-key"))?;
    drop(store);
    let (w, key) = Store::windows(&p)?.load()?;
    ensure!(
        w.config.user == "fixture" && key.as_str() == "dummy-key",
        "DPAPI"
    );
    let policy = Policy::load(&root.join("policy"))?;
    let input = minutes::Input::new(
        "診断",
        "2025-01-01T10:00",
        "",
        "vtt",
        "WEBVTT\n\n00:00:01.000 --> 00:00:05.000\n<v 確認者>明日、手順書を共有します。</v>"
            .as_bytes(),
    )?;
    let n = minutes::generate(input, 1, &policy, &Config::default(), None)?;
    let path = minutes::publish(&n, root)?;
    ensure!(fs::read_to_string(path)?.contains("00:00:01"), "Markdown");
    Ok(())
}

/// Runs on a real Windows runner with temporary profiles. No Teams navigation
/// and no configured API. Exercises the installed WebView2 COM runtime itself.
fn self_test_webview(app: &AppHandle, root: &Path) -> Result<()> {
    let ui = app.get_webview("main").context("main")?;
    let mut ready = false;
    for _ in 0..70 {
        if native::evaluate(
            &ui,
            "({ready:document.documentElement.dataset.assistReady==='yes' && !!document.querySelector('.welcome .tour button')})",
        )
        .is_ok_and(|v| v["ready"] == true)
        {
            ready = true;
            break;
        }
        thread::sleep(Duration::from_millis(200));
    }
    ensure!(ready, "viewer initialization");
    check::sample(&ui)?;
    check::split(&ui)?;
    open_view(app, "review")?;
    check::shortcut(&ui)?;
    let window = app.get_window("main").context("window")?;
    let r = native::bounds(app)?;
    let child = window.add_child(
        WebviewBuilder::new(
            "offline-check",
            WebviewUrl::External("about:blank".parse()?),
        )
        .data_directory(root.join("offline-check"))
        .on_navigation(|u| u.as_str() == "about:blank"),
        r.position,
        r.size,
    )?;
    child.show()?;
    let v = native::evaluate(&child, "({answer:6*7, page:location.protocol})")?;
    ensure!(v["answer"] == 42 && v["page"] == "about:", "WebView2");
    child.hide()?;
    check::conversation(&child, root)?;
    child.close()?;
    Ok(())
}

fn diagnostic_report(handle: &AppHandle, root: &Path) {
    let result = self_test_webview(handle, root);
    let report = match &result {
        Ok(()) => json!({
            "result":"ok", "dpapi":true, "sqlite":true, "markdown":true,
            "split_layout":true,"passive_observation":true,"viewer_ipc":true, "child_webview2":true, "hidden_cdp":true,
            "sample_viewer":true,"today_view":true,"tray_shortcut":true,"fixture_read_test":true, "fixture_draft":true,
            "fixture_block_on_change":true, "fixture_reply":true
        }),
        Err(e) => json!({"result":"failed","stage":e.to_string()}),
    };
    let written = fs::File::create_new("teams-assist-self-test.json")
        .is_ok_and(|file| serde_json::to_writer_pretty(file, &report).is_ok());
    handle.exit(if written && result.is_ok() { 0 } else { 1 });
}

fn background(handle: AppHandle, service: Service) {
    // A WebView must be created off the Windows UI thread. The offline
    // diagnostic, demo and check modes never start the live dock here.
    let _ = service.call(json!({"op":"dock","enabled":true,"demo":false}));
    let mut previous = None;
    loop {
        if let Some(next) = service.activity() {
            if Some(next) != previous && indicator::update(&handle, next).is_ok() {
                previous = Some(next);
            }
        }
        thread::sleep(Duration::from_secs(10));
        let _ = service.tick();
    }
}

fn setup(app: &mut tauri::App, diag: bool, in_tray: bool, check_root: Option<&Path>) -> Result<()> {
    let check = check_root.is_some();
    let temp = if diag {
        Some(tempfile::tempdir()?)
    } else {
        None
    };
    let root = if let Some(path) = check_root {
        path.to_owned()
    } else if let Some(dir) = &temp {
        dir.path().to_path_buf()
    } else {
        app.path().app_local_data_dir()?
    };
    fs::create_dir_all(&root)?;
    if diag {
        self_test_disk(&root)?;
    }
    let handle = app.handle().clone();
    let host = Arc::new(Native::new(handle.clone(), root.clone(), check));
    app.manage(host.clone());
    let service = Service::new(
        if check {
            Store::ephemeral()?
        } else {
            Store::windows(&root.join("assist.sqlite"))?
        },
        root.clone(),
        host,
        if check { Mode::Check } else { Mode::Desktop },
    )?;
    app.manage(service.clone());
    let config = &app.config().app.windows[0];
    let ui = WebviewWindowBuilder::from_config(app, config)?
        .data_directory(root.join("Viewer"))
        .on_navigation(local_ui)
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .visible(!diag && !in_tray)
        .build()?;
    if diag {
        thread::spawn(move || {
            let _temp = temp;
            diagnostic_report(&handle, &root);
        });
    } else if check {
        ui.set_title("Teams Assist  ·  読み取りテスト専用")?;
        let _ = ui.set_focus();
    } else {
        // Some managed Windows shells disable tray icons. Never leave an
        // invisible instance the user cannot open or quit.
        let has_tray = tray(app.handle()).is_ok();
        if !has_tray {
            ui.show()?;
            ui.set_title("Teams Assist（トレイを利用できないため、× で終了）")?;
        }
        if !has_tray || !in_tray {
            let _ = ui.set_focus();
        }
        thread::spawn(move || background(handle, service));
    }
    Ok(())
}

fn start() -> Result<()> {
    let diag = std::env::args().any(|arg| arg == "--self-test");
    // An offline self-test always takes precedence over a live test option.
    let check = !diag && std::env::args().any(|arg| arg == "--check-teams");
    let temp = if check {
        Some(
            tempfile::Builder::new()
                .prefix("teams-assist-check-")
                .tempdir()?,
        )
    } else {
        None
    };
    let check_root = temp.as_ref().map(|d| d.path().to_owned());
    let in_tray = !check && std::env::args().any(|arg| arg == "--tray");
    let mut builder = tauri::Builder::default();
    if !diag && !check {
        builder = builder.plugin(tauri_plugin_single_instance::init(|handle, _, _| {
            show_main(handle)
        }));
    }
    let builder = builder
        .invoke_handler(tauri::generate_handler![assist])
        .on_window_event(move |window, event| {
            if window.label() == "sign-in" && matches!(event, WindowEvent::Destroyed) {
                if let Some(host) = window.app_handle().try_state::<Arc<Native>>() {
                    host.popup_closed();
                }
            }
            if window.label() != "main" {
                return;
            }
            let app = window.app_handle();
            match event {
                WindowEvent::CloseRequested { .. } if check => {
                    if let Some(popup) = app.get_webview_window("sign-in") {
                        let _ = popup.close();
                    }
                }
                WindowEvent::CloseRequested { api, .. }
                    if !diag && app.tray_by_id("assist").is_some() =>
                {
                    api.prevent_close();
                    let _ = window.hide();
                }
                WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => {
                    if let (Some(view), Ok(r)) = (app.get_webview("teams"), native::bounds(app)) {
                        let _ = view.set_bounds(r);
                    }
                }
                _ => {}
            }
        })
        .setup(move |app| Ok(setup(app, diag, in_tray, check_root.as_deref())?));
    let context = tauri::generate_context!();
    if check {
        // Let WebView2 release the temporary InPrivate profile before the
        // TempDir guard is dropped. No tray, scheduler or primary vault.
        builder.build(context)?.run_return(|_, _| {});
        drop(temp);
    } else {
        builder.run(context)?;
    }
    Ok(())
}

pub fn run() {
    if let Err(error) = start() {
        if std::env::args().any(|arg| arg == "--self-test") {
            if let Ok(mut f) = fs::File::create_new("teams-assist-self-test.json") {
                let _ = serde_json::to_writer_pretty(
                    &mut f,
                    &json!({"result":"failed","stage":error.to_string()}),
                );
            }
        } else {
            rfd::MessageDialog::new().set_title("Teams Assist を起動できません")
                .set_description("WebView2 ランタイム、Windows アカウント、データフォルダーの権限をご確認ください。")
                .set_level(rfd::MessageLevel::Error).show();
        }
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restricts_ui() {
        assert!(local_ui(&"http://tauri.localhost/".parse().unwrap()));
        for raw in [
            "https://teams.microsoft.com/",
            "http://tauri.localhost.evil.example",
            "https://login.microsoftonline.com/",
        ] {
            assert!(!local_ui(&raw.parse().unwrap()))
        }
    }
}
