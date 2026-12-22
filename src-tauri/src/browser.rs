//! One small protocol for both the embedded WebView2 and the offline Chromium
//! fixture. There are no arbitrary JavaScript, URL or CDP commands in IPC.
use crate::model::*;
use anyhow::{anyhow, bail, ensure, Context, Result};
use chrono::{DateTime, NaiveDateTime};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::Duration,
};

pub(crate) const ADAPTER: &str = concat!("(", include_str!("browser/surface.js"), ")");
const DEFAULTS: &str = include_str!("../../config/teams-selectors.json");

pub fn selectors(dir: &Path) -> Result<Value> {
    let file = dir.join("teams-selectors.json");
    if !file.exists() {
        use std::io::Write;
        fs::File::create_new(&file)?.write_all(DEFAULTS.as_bytes())?;
    }
    ensure!(
        fs::metadata(&file)?.len() <= 64000,
        "画面設定が大きすぎます。"
    );
    let config: Value =
        serde_json::from_str(fs::read_to_string(file)?.trim_start_matches('\u{feff}'))
            .context("teams-selectors.json の形式を確認してください。")?;
    let defaults: Value = serde_json::from_str(DEFAULTS)?;
    let mut out = defaults.as_object().unwrap().clone();
    for (name, value) in config
        .as_object()
        .context("画面設定には JSON オブジェクトを指定してください。")?
    {
        ensure!(
            out.contains_key(name)
                && value
                    .as_str()
                    .is_some_and(|s| !s.is_empty() && s.len() <= 4000),
            "画面設定の項目や長さを確認してください。"
        );
        out.insert(name.clone(), value.clone());
    }
    Ok(Value::Object(out))
}

pub struct Download {
    pub ext: String,
    pub data: Vec<u8>,
}
/// Platform features are intentionally unavailable in simulations unless
/// explicitly supplied by the fixture.
pub trait Host: Send + Sync {
    fn evaluate(&self, expression: &str) -> Result<Value>;
    fn passive(&self, expression: &str) -> Result<Value> {
        self.evaluate(expression)
    }
    fn restart_signin(&self) -> Result<()> {
        bail!("Windows 版でサインインしてください。")
    }
    fn dock(&self, enabled: bool) -> Result<()> {
        self.show(enabled)
    }
    fn show(&self, _visible: bool) -> Result<()> {
        Ok(())
    }
    /// True only when this call created the WebView, before Teams is ready.
    fn ensure_view(&self) -> Result<bool> {
        Ok(false)
    }
    fn startup(&self, _enabled: bool) -> Result<()> {
        Ok(())
    }
    fn choose(&self, _kind: &str) -> Result<Option<PathBuf>> {
        bail!("この環境でファイル選択は使用できません。")
    }
    fn open_dir(&self, _path: &Path) -> Result<()> {
        bail!("フォルダーを開けません。")
    }
    fn begin_download(&self) -> Result<()> {
        bail!("文字起こしの自動取得はこの環境では使用できません。")
    }
    fn take_download(&self) -> Result<Option<Download>> {
        Ok(None)
    }
    fn cancel_download(&self) {}
    fn wait(&self, millis: u64) {
        thread::sleep(Duration::from_millis(millis))
    }
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Page {
    pub identity: Identity,
    pub messages: Vec<Message>,
    pub start: bool,
    pub end: bool,
    pub partial: bool,
}
impl Page {
    pub(crate) fn guard(&self) -> Value {
        Value::Array(
            self.messages
                .iter()
                .map(|m| json!([m.id, m.author, m.mine, m.time, m.text, m.thread]))
                .collect(),
        )
    }
    pub fn fingerprint(&self) -> String {
        digest(&self.guard())
    }
    pub(crate) fn validate(&self, expected: Option<&Identity>) -> Result<()> {
        let id = &self.identity;
        ensure!(
            expected.is_none_or(|x| x == id),
            "Teams の会話、アカウント、組織が一致しません。"
        );
        ensure!(
            !id.title.is_empty()
                && id.title.len() <= 1000
                && id.key.len() <= 1600
                && id.account.len() <= 1200
                && id.tenant.len() <= 1000,
            "会話名を特定できません。"
        );
        ensure!(
            (1..=120).contains(&self.messages.len()),
            "メッセージを確認できません。"
        );
        let mut ids = HashSet::new();
        for m in &self.messages {
            ensure!(
                !m.id.is_empty()
                    && ids.insert(&m.id)
                    && m.id.len() <= 1400
                    && m.thread.len() <= 1600
                    && m.author.len() <= 600
                    && m.time.len() <= 400
                    && (1..=48000).contains(&m.text.len()),
                "メッセージを識別できません。"
            );
        }
        Ok(())
    }
}

pub struct Scan {
    pub messages: Vec<Message>,
    pub latest: String,
    pub anchor: String,
    pub coverage: String,
    pub reason: String,
}
#[derive(Debug)]
pub enum Outcome {
    Confirmed,
    Refused(String),
    Unknown,
}

fn error(code: &str) -> anyhow::Error {
    anyhow!("{}",match code{
        "auth"|"origin"|"account"=>"Teams のサインイン状態と使用中のアカウント・組織を確認してください。",
        "notReady"|"noMessages"=>"会話を表示できません。Teams のチャットかチャネルでメッセージを開いてください。",
        "wrongChat"|"notFound"=>"登録した会話を特定できません。Teams の一覧から対象を開いてください。",
        "missing"=>"対象の発言が見つかりません。削除・編集の有無を Teams で確認してください。",
        "changed"=>"会話が更新されました。再取得して内容を確認してください。",
        "likeUnavailable"=>"いいねの現在の状態を特定できません。Teams で確認してください。",
        "draft"=>"入力中の文章または添付があります。Teams の入力欄を確認してください。",
        "noThread"|"noEditor"=>"返信先または入力欄を特定できません。Teams で確認してください。",
        "input"|"sendButton"=>"本文の一致または送信ボタンを確認できません。入力欄に下書きが残っている場合があります。",
        "noRecap"=>"会議のまとめが表示されていません。",
        "recapNotReady"=>"会議のまとめを準備中か、閲覧できません。",
        "occurrence"=>"会議の開催回を特定できません。文字起こしファイルを取り込んでください。",
        "noTranscript"=>"文字起こしを取得できません。会議の処理状況と取得権限を確認してください。",
        "noFormat"=>"ダウンロード形式を選択できません。VTT または DOCX ファイルを取り込んでください。",
        "recapBack"=>"会議チャットに戻れません。Teams でチャットを開いてください。",
        _=>"Teams の画面構成を確認できませんでした。"
    })
}

pub struct Driver<'a> {
    pub host: &'a dyn Host,
    pub settings: &'a Value,
    pub cfg: &'a Config,
    pub stop: &'a AtomicBool,
}
impl Driver<'_> {
    fn checked(&self) -> Result<()> {
        ensure!(!self.stop.load(Ordering::SeqCst), "操作を中断しました。");
        Ok(())
    }
    fn eval(&self, op: &str, expected: Option<&Identity>, mut args: Value) -> Result<Value> {
        self.checked()?;
        args["op"] = op.into();
        args["s"] = self.settings.clone();
        if op == "diagnose" {
            args["names"] = json!([]);
            args["user"] = json!("");
        } else {
            args["names"] = json!(self.cfg.names());
            args["user"] = json!(self.cfg.user);
        }
        args["expected"] = json!(expected);
        // Only serialized data follows the fixed function, inside a single
        // Runtime.evaluate argument. Never interpolate user text as code.
        // This predicate is evaluated again in the active document after the
        // native URL check, in case of navigation during the CDP round trip.
        let expr = format!("{ADAPTER}(['https://teams.microsoft.com','https://teams.cloud.microsoft'].includes(location.origin))\n({args})");
        if op == "observe" {
            self.host.passive(&expr)
        } else {
            self.host.evaluate(&expr)
        }
    }
    fn call(&self, op: &str, expected: Option<&Identity>, args: Value) -> Result<Value> {
        let v = self.eval(op, expected, args)?;
        if let Some(code) = v["error"].as_str() {
            return Err(error(code));
        }
        ensure!(v.is_object(), "Teams から応答がありません。");
        Ok(v)
    }
    // Observation is intentionally separate from activate, scan and locate.
    // Only keys already enrolled in this workspace are eligible for a body read.
    pub fn observe(&self, allowed: &[&Identity]) -> Result<Value> {
        self.call("observe", None, json!({"allowed":allowed}))
    }
    pub fn diagnose(&self) -> Result<Value> {
        let data = self.call("diagnose", None, json!({}))?;
        let mut counts = json!({});
        // Require fixed names and numeric counts even if the document changes.
        for field in [
            "account", "tenant", "title", "side", "pane", "body", "author", "time", "editor",
            "composer", "send", "like", "recap",
        ] {
            let value = data["counts"][field]
                .as_i64()
                .filter(|v| (-1..=1_000_000).contains(v))
                .context("画面要素の数を確認できません。")?;
            counts[field] = json!(value)
        }
        for field in [
            "accountKnown",
            "titleKnown",
            "keyKnown",
            "conflict",
            "partial",
            "end",
            "messages",
            "authors",
            "timestamps",
            "stable",
        ] {
            let max = match field {
                "messages" => 120,
                "authors" | "timestamps" | "stable" => {
                    counts["messages"].as_i64().unwrap_or_default()
                }
                _ => 1,
            };
            let value = data["counts"][field]
                .as_i64()
                .filter(|n| (0..=max).contains(n))
                .context("読み取りテストの結果を確認できません。")?;
            counts[field] = json!(value)
        }
        Ok(counts)
    }
    pub fn read(&self, id: Option<&Identity>) -> Result<Page> {
        let mut data = self.call("read", id, json!({}))?;
        let page: Page = serde_json::from_value(data["page"].take())
            .context("Teams のメッセージを読み取れません。")?;
        page.validate(id)?;
        Ok(page)
    }
    fn ready(&self, id: &Identity) -> Result<Page> {
        let mut result = self.read(Some(id));
        for _ in 0..15 {
            if result.is_ok() {
                break;
            }
            self.checked()?;
            self.host.wait(200);
            result = self.read(Some(id));
        }
        result
    }
    fn activate(&self, id: &Identity) -> Result<Page> {
        ensure!(
            id.verified(),
            "会話またはアカウントの識別情報が不足しています。"
        );
        if self.host.ensure_view()? {
            // Let a restored session render after starting in the tray. Only
            // check whether controls exist, never click through sign-in.
            let start = std::time::Instant::now();
            for _ in 0..40 {
                self.checked()?;
                if start.elapsed() >= Duration::from_secs(12)
                    || self
                        .call("loaded", None, json!({}))
                        .is_ok_and(|v| v["ready"] == true)
                {
                    break;
                }
                self.host.wait(300);
            }
        }
        self.call("activate", Some(id), json!({}))?;
        self.host.wait(350);
        self.ready(id)
    }
    fn bottom(&self, id: &Identity, page: Page) -> Result<Page> {
        let mut p = page;
        for _ in 0..4 {
            if p.end {
                return Ok(p);
            }
            self.call("bottom", Some(id), json!({}))?;
            self.host.wait(350);
            p = self.ready(id)?;
        }
        Ok(p)
    }
    pub fn locate(&self, id: &Identity, mid: &str) -> Result<()> {
        let mut p = self.activate(id)?;
        if mid.is_empty() {
            return Ok(());
        }
        for n in 0..=self.cfg.max_scrolls {
            if p.messages.iter().any(|m| m.id == mid) {
                self.call("locate", Some(id), json!({"target":mid}))?;
                return Ok(());
            }
            if p.start || n == self.cfg.max_scrolls {
                break;
            }
            self.call("older", Some(id), json!({}))?;
            self.host.wait(400);
            p = self.ready(id)?;
        }
        Err(error("missing"))
    }
    pub fn scan(&self, source: &Source) -> Result<Scan> {
        let id = &source.identity;
        let mut page = self.bottom(id, self.activate(id)?)?;
        let latest = page.fingerprint();
        let last = page.messages.last().unwrap().id.clone();
        let mut subset = page.partial || !page.end;
        let mut ids = HashSet::new();
        let mut all = vec![];
        let mut scrolled = false;
        let mut contiguous = true;
        for i in 0..=self.cfg.max_scrolls {
            let mut prepend = vec![];
            let mut overlap = false;
            for message in page.messages {
                if ids.insert(message.id.clone()) {
                    prepend.push(message)
                } else {
                    overlap = true;
                }
            }
            if i > 0 && !overlap {
                contiguous = false
            }
            subset |= page.partial;
            prepend.append(&mut all);
            all = prepend;
            if source.anchor.is_empty()
                || ids.contains(&source.anchor)
                || page.start
                || i == self.cfg.max_scrolls
                || ids.len() >= MAX_MESSAGES
            {
                break;
            }
            self.call("older", Some(id), json!({}))?;
            self.host.wait(400);
            page = self.ready(id)?;
            scrolled = true;
        }
        if scrolled {
            let returned = self.bottom(id, self.ready(id)?)?;
            subset |= !returned.end || returned.fingerprint() != latest;
        }
        let gap = !source.anchor.is_empty() && (!ids.contains(&source.anchor) || !contiguous);
        let unstable = all.iter().any(|m| !m.stable || m.author.is_empty());
        let (coverage, reason) = if gap {
            ("gap","前回の確認位置に到達できません。Teams で履歴を確認し、必要に応じて基準を更新してください。")
        } else if subset || unstable {
            (
                "partial",
                "一部の発言、投稿者、または末尾を特定できません。原文を確認してください。",
            )
        } else if source.anchor.is_empty() {
            (
                "initial",
                "初回は現在の画面付近から取得しました。過去の全履歴は対象外です。",
            )
        } else {
            ("ok", "")
        };
        Ok(Scan {
            messages: all,
            latest,
            anchor: if gap || subset {
                source.anchor.clone()
            } else {
                last
            },
            coverage: coverage.into(),
            reason: reason.into(),
        })
    }
    pub fn fresh(&self, source: &Source, target: &str, signature: &str) -> Result<Page> {
        ensure!(
            matches!(source.coverage.as_str(), "ok" | "initial") && source.enabled,
            "取得結果に不足があります。同期してからもう一度お試しください。"
        );
        let id = &source.identity;
        let p = self.bottom(id, self.activate(id)?)?;
        ensure!(
            p.end && !p.partial && p.fingerprint() == source.latest,
            "新着・編集・削除の可能性があります。最新の会話を取得してください。"
        );
        ensure!(
            p.messages
                .iter()
                .any(|m| m.stable && m.id == target && m.signature() == signature),
            "対象の発言の一致を確認できません。"
        );
        Ok(p)
    }
    /// Called only after the durable 'sending' record has been written.
    pub fn deliver(&self, page: &Page, target: &str, mode: &str, text: &str) -> Outcome {
        let id = &page.identity;
        let args = json!({"guard":page.guard(),"target":target,"text":text});
        let action = if mode == "like" { "like" } else { "send" };
        let prepare = || -> Result<()> {
            if mode == "like" {
                self.call("hover", Some(id), args.clone())?;
                self.host.wait(260);
            } else {
                if id.channel {
                    self.call("replyEditor", Some(id), args.clone())?;
                    self.host.wait(280);
                }
                self.call("compose", Some(id), args.clone())?;
                self.host.wait(350);
            }
            self.checked()
        };
        if let Err(e) = prepare() {
            return Outcome::Refused(e.to_string());
        }
        let Ok(submitted) = self.eval(action, Some(id), args) else {
            return Outcome::Unknown;
        };
        if let Some(code) = submitted["error"].as_str() {
            return Outcome::Refused(error(code).to_string());
        }
        if submitted["ok"] != true {
            return Outcome::Unknown;
        }
        for _ in 0..16 {
            self.host.wait(400);
            if self.checked().is_err() {
                break;
            }
            if mode == "like" {
                if self
                    .call("likeState", Some(id), json!({"target":target}))
                    .is_ok_and(|v| v["liked"] == true)
                {
                    return Outcome::Confirmed;
                }
            } else if let Ok(current) = self.read(Some(id)) {
                let thread = page
                    .messages
                    .iter()
                    .find(|m| m.id == target)
                    .map(|m| &m.thread);
                if current.messages.iter().any(|m| {
                    m.mine
                        && m.stable
                        && m.text == text
                        && !page.messages.iter().any(|p| p.id == m.id)
                        && (!id.channel || Some(&m.thread) == thread)
                }) {
                    return Outcome::Confirmed;
                }
            }
        }
        Outcome::Unknown
    }
    pub fn recap(&self, source: &Source) -> Result<(String, Download)> {
        self.recap_at(source, "", false)
    }
    pub fn recap_at(
        &self,
        source: &Source,
        expected: &str,
        select: bool,
    ) -> Result<(String, Download)> {
        let id = Some(&source.identity);
        // When the user has chosen an occurrence in Teams, preserve that choice.
        let already = select && self.call("recapCheck", id, json!({})).is_ok();
        if !already {
            if select {
                self.activate(&source.identity)?;
            }
            self.call("recap", id, json!({}))?;
        }
        let download = || -> Result<(String, Download)> {
            let mut result = Err(error("recapNotReady"));
            for _ in 0..15 {
                self.checked()?;
                self.host.wait(250);
                result = self.call("recapCheck", id, json!({}));
                if result.is_ok() {
                    break;
                }
            }
            let info = result?;
            let stamp = info["stamp"]
                .as_str()
                .context("開催日時を確認できません。")?;
            let started = meeting_time(stamp)?;
            ensure!(expected.is_empty() || started == expected,
                "開催回が異なります。Teams の「まとめ」で該当日時を選ぶか、文字起こしファイルを取り込んでください。");
            self.host.begin_download()?;
            let args = json!({"stamp":stamp});
            self.call("recapDownload", id, args.clone())?;
            for i in 0..80 {
                self.checked()?;
                self.host.wait(250);
                if let Some(file) = self.host.take_download()? {
                    let after = self.call("recapCheck", id, json!({}))?;
                    ensure!(after["stamp"] == stamp, "会議の開催回が変わりました。");
                    return Ok((started, file));
                }
                if i == 3 {
                    let _ = self.call("recapVtt", id, args.clone());
                }
            }
            bail!("文字起こしを取得できませんでした。VTT または DOCX を取り込んでください。")
        };
        let result = download();
        self.host.cancel_download();
        if !already {
            let _ = self.call("recapBack", id, json!({}));
        }
        result
    }
}

pub(crate) fn meeting_time(s: &str) -> Result<String> {
    if let Ok(dt) = DateTime::parse_from_rfc3339(s) {
        ensure!(dt.timestamp() < now(), "未開催の会議です。");
        return Ok(local(dt.timestamp()).format("%Y-%m-%dT%H:%M").to_string());
    }
    for fmt in [
        "%Y-%m-%dT%H:%M",
        "%Y-%m-%d %H:%M",
        "%Y年%m月%d日 %H:%M",
        "%Y/%m/%d %H:%M",
    ] {
        if let Ok(dt) = NaiveDateTime::parse_from_str(s, fmt) {
            ensure!(dt < local(now()).naive_local(), "未開催の会議です。");
            return Ok(dt.format("%Y-%m-%dT%H:%M").to_string());
        }
    }
    Err(error("occurrence"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recurring_meeting_needs_a_date() {
        assert!(meeting_time("2025年1月2日").is_err());
        assert_eq!(
            meeting_time("2025-01-01T00:30:00Z").unwrap(),
            "2025-01-01T09:30"
        );
        assert_eq!(
            meeting_time("2025年1月2日 09:00").unwrap(),
            "2025-01-02T09:00"
        );
        assert!(meeting_time("meeting-identifier").is_err());
    }
    #[test]
    fn no_script_overrides() {
        let d = tempfile::tempdir().unwrap();
        assert!(selectors(d.path()).is_ok());
        fs::write(
            d.path().join("teams-selectors.json"),
            r#"{"evaluate":"anything"}"#,
        )
        .unwrap();
        assert!(selectors(d.path()).is_err());
    }
}
