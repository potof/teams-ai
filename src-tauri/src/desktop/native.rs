use crate::{
    browser::{Download, Host},
    minutes::MAX_FILE,
    model::uid,
};
use anyhow::{anyhow, bail, ensure, Context, Result};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{mpsc, Arc, Mutex},
    time::Duration,
};
use tauri::{
    webview::{DownloadEvent, NewWindowResponse, PermissionResponse, WebviewBuilder},
    AppHandle, LogicalPosition, LogicalSize, Manager, Rect, Webview, WebviewUrl,
    WebviewWindowBuilder, Wry,
};
use url::Url;
use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
use windows::core::{w, HSTRING};

pub(super) fn teams_page(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && matches!(
            url.host_str(),
            Some("teams.microsoft.com" | "teams.cloud.microsoft")
        )
}
fn auth_page(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && matches!(
            url.host_str(),
            Some(
                "login.microsoftonline.com"
                    | "login.microsoft.com"
                    | "login.windows.net"
                    | "login.live.com"
                    | "account.live.com"
                    | "login.microsoftonline-p.com"
                    | "device.login.microsoftonline.com"
                    | "autologon.microsoftazuread-sso.com"
                    | "mysignins.microsoft.com"
                    | "account.activedirectory.windowsazure.com"
            )
        )
}
fn allowed(url: &Url) -> bool {
    teams_page(url) || auth_page(url)
}
fn allowed_download(url: &Url) -> bool {
    if teams_page(url) {
        return true;
    }
    if url.scheme() == "blob" {
        return Url::parse(url.path()).is_ok_and(|ref inner| teams_page(inner));
    }
    let host = url.host_str().unwrap_or_default();
    url.scheme() == "https"
        && url.port().is_none()
        && (host.ends_with(".sharepoint.com")
            || host.ends_with(".teams.microsoft.com")
            || host.ends_with(".teams.cloud.microsoft"))
}

/// This function is called from the serial background worker. WebView2 itself
/// stays on the Windows UI thread and reports completion via a bounded wait.
pub(super) fn evaluate(view: &Webview<Wry>, expression: &str) -> Result<Value> {
    let params=json!({"expression":expression,"returnByValue":true,"awaitPromise":false,"userGesture":true,
        "silent":true,"timeout":6500}).to_string();
    let (tx, rx) = mpsc::channel::<Option<String>>();
    view.with_webview(move |platform| {
        let done = tx.clone();
        let callback =
            CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |hr, s| {
                let _ = done.send(hr.ok().map(|_| s));
                Ok(())
            }));
        // Controller and callback live in the WebView's owning apartment.
        let result = unsafe {
            platform.controller().CoreWebView2().and_then(|core| {
                core.CallDevToolsProtocolMethod(
                    w!("Runtime.evaluate"),
                    &HSTRING::from(params),
                    &callback,
                )
            })
        };
        if result.is_err() {
            let _ = tx.send(None);
        }
    })
    .context("WebView2 に接続できません。")?;
    let raw = rx
        .recv_timeout(Duration::from_secs(10))
        .ok()
        .flatten()
        .context("WebView2 の応答がありません。Teams の画面を開いてください。")?;
    ensure!(raw.len() < 16 * 1024 * 1024, "画面の応答が大きすぎます。");
    let mut data: Value = serde_json::from_str(&raw).context("画面の応答を読み取れません。")?;
    ensure!(
        data.get("exceptionDetails").is_none() && data.pointer("/result/value").is_some(),
        "画面の読み取りに失敗しました。Teams の表示と画面設定を確認してください。"
    );
    Ok(data["result"]["value"].take())
}

pub(super) fn bounds(app: &AppHandle) -> Result<Rect> {
    let window = app.get_window("main").context("画面を開けません。")?;
    let size = window
        .inner_size()?
        .to_logical::<f64>(window.scale_factor()?);
    Ok(Rect {
        position: LogicalPosition::new(0., 68.).into(),
        size: LogicalSize::new(size.width.max(400.), (size.height - 68.).max(300.)).into(),
    })
}

struct Capture {
    dir: tempfile::TempDir,
    file: Option<PathBuf>,
    result: Option<bool>,
}
impl Capture {
    fn handle(&mut self, event: DownloadEvent<'_>) -> bool {
        match event {
            DownloadEvent::Requested { url, destination } => {
                if self.file.is_some() || !allowed_download(&url) {
                    return false;
                }
                let ext = destination
                    .extension()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                if !matches!(ext.as_str(), "vtt" | "docx") {
                    return false;
                }
                let path = self.dir.path().join(format!("{}.{}", uid(), ext));
                *destination = path.clone();
                self.file = Some(path);
                true
            }
            DownloadEvent::Finished { path, success, .. } => {
                if self.file.is_some() && (path.is_none() || path == self.file) {
                    self.result = Some(success);
                }
                true
            }
            _ => false,
        }
    }
}
#[derive(Clone)]
pub struct Native {
    pub app: AppHandle,
    root: PathBuf,
    check: bool,
    capture: Arc<Mutex<Option<Capture>>>,
}
impl Native {
    pub fn new(app: AppHandle, root: PathBuf, check: bool) -> Self {
        Self {
            app,
            root,
            check,
            capture: Arc::new(Mutex::new(None)),
        }
    }
    fn child(&self) -> Result<Webview<Wry>> {
        self.app
            .get_webview("teams")
            .context("Teams の表示を初期化できません。")
    }
}
impl Host for Native {
    fn ensure_view(&self) -> Result<bool> {
        if self.app.get_webview("teams").is_some() {
            return Ok(false);
        }
        let app = self.app.clone();
        let dir = self.root.join("TeamsWebView2");
        fs::create_dir_all(&dir)?;
        let capture = self.capture.clone();
        let check = self.check;
        let builder = WebviewBuilder::new(
            "teams",
            WebviewUrl::External("https://teams.microsoft.com/v2/".parse()?),
        )
        .data_directory(dir)
        .incognito(check)
        .on_navigation(allowed)
        .devtools(false)
        .on_permission_request(|_, _| PermissionResponse::Deny)
        .on_new_window(move |url, features| {
            if !auth_page(&url) {
                return NewWindowResponse::Deny;
            }
            let popup = WebviewWindowBuilder::new(
                &app,
                "sign-in",
                WebviewUrl::External("about:blank".parse().unwrap()),
            )
            .window_features(features)
            .incognito(check)
            .on_download(|_, _| false)
            .on_permission_request(|_, _| PermissionResponse::Deny)
            .title("Microsoft アカウントのサインイン")
            .on_navigation(|url| allowed(url) || url.as_str() == "about:blank")
            .on_new_window(|_, _| NewWindowResponse::Deny)
            .devtools(false)
            .build();
            match popup {
                Ok(window) => NewWindowResponse::Create { window },
                Err(_) => NewWindowResponse::Deny,
            }
        })
        .on_download(move |_, event| {
            capture
                .lock()
                .is_ok_and(|mut slot| slot.as_mut().is_some_and(|c| c.handle(event)))
        });
        let rect = bounds(&self.app)?;
        let window = self
            .app
            .get_window("main")
            .context("メイン画面がありません。")?;
        let view = window.add_child(builder, rect.position, rect.size)?;
        view.hide()?;
        Ok(true)
    }
    fn show(&self, visible: bool) -> Result<()> {
        if visible {
            self.ensure_view()?;
            let view = self.child()?;
            view.set_bounds(bounds(&self.app)?)?;
            view.show()?;
            view.set_focus()?;
        } else if let Some(view) = self.app.get_webview("teams") {
            view.hide()?;
            if let Some(main) = self.app.get_webview("main") {
                main.set_focus()?;
            }
        }
        Ok(())
    }
    fn evaluate(&self, expr: &str) -> Result<Value> {
        let view = self.child()?;
        if self.app.get_window("sign-in").is_some() || !teams_page(&view.url()?) {
            bail!("Teams を開き、サインインと多要素認証を完了してください。")
        }
        evaluate(&view, expr)
    }
    fn begin_download(&self) -> Result<()> {
        let parent = self.root.join("Incoming");
        fs::create_dir_all(&parent)?;
        let dir = tempfile::Builder::new()
            .prefix("transcript-")
            .tempdir_in(parent)?;
        let mut slot = self
            .capture
            .lock()
            .map_err(|_| anyhow!("ダウンロードを準備できません。"))?;
        *slot = Some(Capture {
            dir,
            file: None,
            result: None,
        });
        Ok(())
    }
    fn take_download(&self) -> Result<Option<Download>> {
        let slot = self
            .capture
            .lock()
            .map_err(|_| anyhow!("ダウンロードを確認できません。"))?;
        let Some(c) = slot.as_ref() else {
            return Ok(None);
        };
        let Some(done) = c.result else {
            return Ok(None);
        };
        ensure!(done, "ダウンロードに失敗しました。");
        let path = c.file.as_ref().context("ダウンロード先が不明です。")?;
        ensure!(
            fs::metadata(path)?.len() <= MAX_FILE as u64,
            "文字起こしは16 MBまでです。"
        );
        let ext = path.extension().unwrap().to_string_lossy().to_string();
        Ok(Some(Download {
            ext,
            data: fs::read(path)?,
        }))
    }
    fn cancel_download(&self) {
        if let Ok(mut slot) = self.capture.lock() {
            *slot = None
        }
    }
    fn choose(&self, kind: &str) -> Result<Option<PathBuf>> {
        let dialog = rfd::FileDialog::new();
        Ok(match kind {
            "directory" => dialog.set_title("専用フォルダーを選択").pick_folder(),
            "transcript" => dialog
                .set_title("Teams の文字起こしを選択")
                .add_filter("文字起こし", &["vtt", "docx", "txt"])
                .pick_file(),
            v if v.starts_with("export:") => dialog
                .set_title("議事録のコピーを保存")
                .set_file_name(&v[7..])
                .add_filter("Markdown", &["md"])
                .save_file(),
            _ => bail!("ファイル選択の種類が不正です。"),
        })
    }
    fn open_dir(&self, path: &Path) -> Result<()> {
        ensure!(
            path.is_absolute() && path.is_dir(),
            "フォルダーを開けません。"
        );
        std::process::Command::new("explorer.exe")
            .arg(path)
            .spawn()
            .context("エクスプローラーを起動できません。")?;
        Ok(())
    }
    fn startup(&self, enabled: bool) -> Result<()> {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::System::Registry::*;
        let wide = |s: &str| {
            std::ffi::OsStr::new(s)
                .encode_wide()
                .chain([0])
                .collect::<Vec<_>>()
        };
        let key = wide(r"Software\Microsoft\Windows\CurrentVersion\Run");
        let name = wide("TeamsAssist");
        let path = std::env::current_exe()?;
        let value = wide(&format!("\"{}\" --tray", path.display()));
        // HKCU, only our own Run value, only at the user's explicit request.
        let rc = unsafe {
            if enabled {
                RegSetKeyValueW(
                    HKEY_CURRENT_USER,
                    key.as_ptr(),
                    name.as_ptr(),
                    REG_SZ,
                    value.as_ptr().cast(),
                    (value.len() * 2) as u32,
                )
            } else {
                RegDeleteKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr())
            }
        };
        ensure!(
            rc == 0 || (!enabled && rc == 2),
            "Windows の自動起動設定を変更できません。"
        );
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restricts_cdp_and_downloads() {
        let parse = |s: &str| Url::parse(s).unwrap();
        assert!(teams_page(&parse("https://teams.cloud.microsoft/")));
        for u in [
            "http://teams.microsoft.com",
            "https://teams.microsoft.com.evil.example/",
            "https://login.microsoftonline.com/",
            "https://teams.microsoft.com:9443",
        ] {
            assert!(!teams_page(&parse(u)));
        }
        assert!(allowed_download(&parse(
            "blob:https://teams.microsoft.com/id"
        )));
        assert!(!allowed_download(&parse("blob:https://other.example/id")));
    }
}
