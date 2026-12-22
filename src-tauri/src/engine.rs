//! Serialized operations. The only place that consumes a one-use approval is
//! posting::confirm. Scheduled work can only call sync and maintenance.
mod candidates;
mod changes;
mod import;
mod posting;
mod sync;

use crate::{
    ai::{Model, OpenAi, Policy},
    browser::{self, Driver, Host},
    minutes,
    model::*,
    sample,
    storage::Store,
};
use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};
use zeroize::Zeroizing;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Desktop,
    Lab,
    Demo,
    /// A dedicated, temporary WebView and no workspace operations.
    Check,
}

pub struct Engine {
    pub(crate) w: Workspace,
    store: Store,
    token: Zeroizing<String>,
    root: PathBuf,
    host: Arc<dyn Host>,
    stop: Arc<AtomicBool>,
    pub(crate) mode: Mode,
    pub(crate) manual: bool,
    pub(crate) docked: bool,
    pub(crate) monitor: Value,
    approval: Option<posting::Approval>,
    import: Option<import::File>,
    chosen: Vec<PathBuf>,
    _temp: Option<tempfile::TempDir>,
}

fn field<'a>(req: &'a Value, key: &str) -> Result<&'a str> {
    req[key]
        .as_str()
        .context("操作に必要なデータがありません。")
}
fn string(req: &Value, key: &str) -> String {
    req[key].as_str().unwrap_or_default().to_owned()
}
fn flag(req: &Value, key: &str) -> bool {
    req[key].as_bool().unwrap_or(false)
}

impl Engine {
    pub fn new(
        mut store: Store,
        root: PathBuf,
        host: Arc<dyn Host>,
        stop: Arc<AtomicBool>,
        mode: Mode,
    ) -> Result<Self> {
        let (mut w, token) = store.load()?;
        if mode == Mode::Demo {
            w = sample::seed()?
        }
        let config_dir = root.join("config");
        std::fs::create_dir_all(&config_dir)?;
        if w.config.output_dir.is_empty() {
            w.config.output_dir = root.join("Minutes").to_string_lossy().into_owned();
        }
        w.config.validate()?;
        w.prune(now());
        if let Err(e) = Policy::load(&config_dir).and_then(|_| browser::selectors(&config_dir)) {
            w.last_error = e.to_string();
            w.paused = true;
        }
        store.save(&w, None)?;
        Ok(Self {
            w,
            token,
            store,
            root,
            host,
            stop,
            mode,
            manual: false,
            docked: false,
            monitor: Value::Null,
            approval: None,
            import: None,
            chosen: vec![],
            _temp: None,
        })
    }
    pub fn demo(&self) -> Result<Self> {
        ensure!(self.mode != Mode::Check, "読み取りテスト専用です。");
        ensure!(!self.manual, "先に Teams を閉じてください。");
        let temp = tempfile::tempdir()?;
        let mut demo = Self::new(
            Store::ephemeral()?,
            temp.path().into(),
            self.host.clone(),
            self.stop.clone(),
            Mode::Demo,
        )?;
        demo._temp = Some(temp);
        Ok(demo)
    }
    pub fn public(&self) -> Value {
        let mut w = json!(&self.w);
        w.as_object_mut().unwrap().remove("import_hashes");
        w.as_object_mut().unwrap().remove("hidden_candidates");
        for s in w["sources"].as_array_mut().unwrap() {
            s.as_object_mut().unwrap().remove("observed");
        }
        json!({"w":w,"demo":self.mode==Mode::Demo,"check":self.mode==Mode::Check,"manual":self.manual,"docked":self.docked,"monitor":self.monitor,"has_key":!self.token.is_empty(),"review_count":self.w.review_count(),
            "candidates":self.candidates(),
            "config_dir":self.root.join("config").to_string_lossy(),"demo_time":sample::DATE})
    }
    fn save(&mut self) -> Result<()> {
        self.w.revision += 1;
        self.store.save(&self.w, None)
    }
    fn id_index(&self, id: &str) -> Result<usize> {
        self.w
            .sources
            .iter()
            .position(|s| s.id == id)
            .context("対象の会話が見つかりません。")
    }
    fn item_index(&self, id: &str) -> Result<usize> {
        self.w
            .items
            .iter()
            .position(|s| s.id == id)
            .context("対象の項目が見つかりません。")
    }
    fn config_dir(&self) -> PathBuf {
        self.root.join("config")
    }
    fn driver<'a>(&'a self, selectors: &'a Value) -> Driver<'a> {
        Driver {
            host: self.host.as_ref(),
            settings: selectors,
            cfg: &self.w.config,
            stop: &self.stop,
        }
    }
    fn model(&self) -> Result<Option<OpenAi<'_>>> {
        if self.w.config.use_ai && self.mode != Mode::Demo {
            Ok(Some(
                OpenAi::new(&self.w.config, &self.token)?.interruptible(&self.stop),
            ))
        } else {
            Ok(None)
        }
    }
    fn checked(&self) -> Result<()> {
        ensure!(!self.stop.load(Ordering::SeqCst), "操作を中断しました。");
        Ok(())
    }
    pub fn dismiss(&mut self) {
        self.approval = None;
        self.import = None;
    }
    pub fn maintenance(&mut self) -> Result<bool> {
        let t = now();
        if self.approval.as_ref().is_some_and(|a| a.expires < t) {
            self.approval = None
        }
        if self.import.as_ref().is_some_and(|f| f.expires < t) {
            self.import = None
        }
        let cfg = &self.w.config;
        if self.w.items.iter().any(|x| {
            (x.status == "held" && x.snooze_until > 0 && x.snooze_until <= t)
                || x.updated < t - cfg.summary_days * DAY
                    && !matches!(x.status.as_str(), "unknown" | "sending")
        }) || self
            .w
            .sources
            .iter()
            .any(|s| s.messages.iter().any(|m| m.seen < t - cfg.chat_days * DAY))
            || self
                .w
                .audit
                .last()
                .is_some_and(|a| a.ts < t - cfg.audit_days * DAY)
            || self.w.deliveries.iter().any(|d| {
                d.ts < t - cfg.audit_days * DAY
                    && !matches!(d.state.as_str(), "unknown" | "sending")
            })
        {
            self.w.prune(t);
            self.save()?;
            return Ok(true);
        }
        Ok(false)
    }
    pub(crate) fn observing(&self) -> bool {
        (self.mode == Mode::Desktop || (self.mode == Mode::Lab && self.docked))
            && !self.manual
            && !self.w.paused
            && self.approval.is_none()
    }
    pub fn scheduled(&self) -> bool {
        matches!(self.mode, Mode::Desktop | Mode::Lab)
            && !self.manual
            && self.approval.is_none()
            && !self.w.paused
            && self.w.config.automatic
            && self.w.last_sync + self.w.config.interval_minutes * 60 <= now()
            && ((self.mode == Mode::Lab
                && !self.docked
                && self.w.sources.iter().any(|s| s.enabled))
                || !self.w.config.watch_dir.is_empty())
    }
    /// Roll back uncommitted in-memory edits on failure. An interrupted
    /// delivery is reloaded as 'unknown' from its durable write-ahead record.
    pub fn execute(&mut self, req: Value) -> Result<Value> {
        let op = field(&req, "op")?.to_owned();
        if self.mode == Mode::Check {
            ensure!(
                op == "diagnose"
                    || (op == "teams"
                        && string(&req, "id").is_empty()
                        && string(&req, "message").is_empty()),
                "読み取りテストでは会話の表示と診断のみ利用できます。"
            );
        }
        if op != "confirm" {
            self.approval = None
        }
        let res = self.dispatch(&op, req).and_then(|value| {
            if !matches!(
                op.as_str(),
                "meeting_files"
                    | "dock"
                    | "inspect"
                    | "teams"
                    | "diagnose"
                    | "task_prefill"
                    | "choose"
                    | "directory"
                    | "begin_import"
                    | "discard"
                    | "prepare"
                    | "probe"
                    | "config"
            ) {
                self.save()?;
            }
            Ok(value)
        });
        if let Err(e) = res {
            let (w, key) = self.store.load()?;
            self.w = w;
            self.token = key;
            if matches!(
                op.as_str(),
                "watch_files"
                    | "sync"
                    | "register"
                    | "confirm"
                    | "import"
                    | "prepare"
                    | "analyze"
                    | "generate"
            ) {
                if op == "sync" || op == "watch_files" {
                    self.w.last_sync = now();
                    self.w.last_error = e.to_string();
                }
                self.w.log(
                    match op.as_str() {
                        "sync" | "register" => "取得を中断",
                        "prepare" | "confirm" => "送信を中断",
                        "analyze" => "解析を中断",
                        _ => "取り込みを中断",
                    },
                    &clean(&e.to_string(), 180),
                    "",
                );
                self.save()?;
            }
            return Err(e);
        }
        res
    }
    fn dispatch(&mut self, op: &str, mut req: Value) -> Result<Value> {
        let id = string(&req, "id");
        let live = self.mode != Mode::Demo;
        match op {
            "config" | "probe" => self.settings(op, &mut req),
            "choose" => {
                ensure!(
                    live && self.mode == Mode::Desktop,
                    "この環境では使用できません。"
                );
                let Some(dir) = self.host.choose("directory")? else {
                    return Ok(Value::Null);
                };
                ensure!(
                    dir.is_dir() && dir.is_absolute(),
                    "フォルダーを確認してください。"
                );
                self.chosen.push(dir.clone());
                Ok(json!({"dir":dir.to_string_lossy()}))
            }
            "directory" => {
                ensure!(self.mode == Mode::Desktop, "この環境では使用できません。");
                let dir = match field(&req, "kind")? {
                    "config" => self.config_dir(),
                    "minutes" => PathBuf::from(&self.w.config.output_dir),
                    "note" => self
                        .w
                        .notes
                        .iter()
                        .find(|n| n.id == id)
                        .and_then(|n| Path::new(&n.path).parent())
                        .context("保存先がありません。")?
                        .to_owned(),
                    _ => bail!("フォルダーを確認してください。"),
                };
                std::fs::create_dir_all(&dir)?;
                self.host.open_dir(&dir)?;
                Ok(Value::Null)
            }
            "dock" => {
                ensure!(!self.manual, "先に一覧へ戻ってください。");
                let enabled = flag(&req, "enabled");
                if live && self.docked != enabled {
                    self.host.dock(enabled)?;
                }
                self.docked = enabled;
                self.monitor = Value::Null;
                Ok(Value::Null)
            }
            "watch_files" => {
                ensure!(
                    live && !self.manual && self.w.config.automatic && !self.w.paused,
                    "取り込みフォルダーの定期確認はオフです。"
                );
                self.w.last_sync = now();
                self.watch()?;
                Ok(Value::Null)
            }
            "teams" => {
                ensure!(live, "サンプルでは Teams は開きません。");
                let show = flag(&req, "visible");
                if flag(&req, "restart") {
                    ensure!(
                        (self.manual || self.docked) && show && id.is_empty(),
                        "Teams の画面を開いてください。"
                    );
                    self.host.restart_signin()?;
                    return Ok(Value::Null);
                }
                if !self.docked {
                    self.host.show(show)?;
                    self.manual = show;
                }
                if show && !id.is_empty() {
                    let source = &self.w.sources[self.id_index(&id)?];
                    let selectors = browser::selectors(&self.config_dir())?;
                    if let Err(e) = self
                        .driver(&selectors)
                        .locate(&source.identity, &string(&req, "message"))
                    {
                        return Ok(json!({"warning":e.to_string()}));
                    }
                }
                Ok(Value::Null)
            }
            "diagnose" => {
                ensure!(
                    (self.manual || self.docked) && live,
                    "Teams の画面を開いてください。"
                );
                let settings = browser::selectors(&self.config_dir())?;
                let counts = self.driver(&settings).diagnose()?;
                if !self.docked {
                    self.host.show(false)?;
                }
                Ok(counts)
            }
            "inspect" => {
                ensure!(
                    (self.manual || self.docked) && live,
                    "Teams の画面を開いてください。"
                );
                let settings = browser::selectors(&self.config_dir())?;
                let page = self.driver(&settings).read(None)?;
                if !self.docked {
                    self.host.show(false)?;
                }
                let existing = self.w.sources.iter().find(|s| s.identity == page.identity);
                Ok(
                    json!({"identity":page.identity,"verified":page.identity.verified(),"count":page.messages.len(),
                    "partial":page.partial,"id":existing.map(|s|&s.id)}),
                )
            }
            "meeting_files" => self.meeting_files(),
            "summarize" => self.summarize(&req),
            "register" => self.register(&req),
            "source" => self.change_source(&req),
            "sync" => self.sync(&id, flag(&req, "recap")),
            "analyze" => self.analyze(&id),
            "pause" => {
                self.w.paused = flag(&req, "paused");
                self.w.log(
                    "自動確認",
                    if self.w.paused {
                        "一時停止"
                    } else {
                        "再開"
                    },
                    "",
                );
                Ok(Value::Null)
            }
            "prepare" => self.prepare(&req),
            "confirm" => self.confirm(&req),
            "resolve" => self.resolve(&req),
            "discard" => {
                self.dismiss();
                Ok(Value::Null)
            }
            "review" => self.review(&req),
            "item" => self.change_item(&req),
            "task_prefill" => self.task_prefill(&req),
            "task_batch" => self.task_batch(&req),
            "candidate" => self.candidate_visibility(&req),
            "task" => self.change_task(&req),
            "begin_import" => self.begin_import(&req),
            "import" => self.import(&req),
            "edit_note" => self.edit_note(&req),
            "generate" => self.regenerate(&id),
            "export" => self.export(&id),
            _ => bail!("この操作は利用できません。"),
        }
    }
    fn settings(&mut self, op: &str, req: &mut Value) -> Result<Value> {
        ensure!(
            self.mode != Mode::Demo,
            "サンプル中の接続設定は変更できません。"
        );
        let cfg: Config = serde_json::from_value(req["config"].take())
            .context("設定の形式を確認してください。")?;
        cfg.validate()?;
        let prev = &self.w.config;
        let has_new = req["key"].as_str().is_some_and(|x| !x.trim().is_empty());
        let changed = cfg.endpoint.trim() != prev.endpoint.trim() || prev.auth != cfg.auth;
        let key = if has_new {
            let v = req["key"].take();
            Zeroizing::new(v.as_str().unwrap().trim().to_string())
        } else if flag(req, "clear_key") || changed {
            Zeroizing::new(String::new())
        } else {
            self.token.clone()
        };
        ensure!(
            key.len() <= 8192 && !key.contains(['\n', '\r']),
            "キーの形式を確認してください。"
        );
        if self.mode == Mode::Lab {
            ensure!(
                cfg.endpoint.is_empty()
                    || crate::ai::endpoint(&cfg.endpoint)?.host_str() == Some("127.0.0.1"),
                "試験環境から接続できるのは 127.0.0.1 のみです。"
            );
            ensure!(!cfg.start_at_login, "試験環境では自動起動は使えません。");
        }
        if cfg.use_ai || op == "probe" {
            let ai = OpenAi::new(&cfg, &key)?;
            if op == "probe" {
                let res = ai.complete(
                    "接続テストです。JSON で {\"ok\":true} とだけ返してください。",
                    &json!({"ping":true}),
                )?;
                ensure!(
                    res["ok"] == true,
                    "接続できましたが、応答の形式が異なります。"
                );
                return Ok(json!({"ok":true}));
            }
        }
        if cfg.output_dir != prev.output_dir {
            ensure!(
                self.chosen.contains(&PathBuf::from(&cfg.output_dir)),
                "保存先をフォルダー選択から指定してください。"
            );
        }
        if !cfg.watch_dir.is_empty() && cfg.watch_dir != prev.watch_dir {
            ensure!(
                self.chosen.contains(&PathBuf::from(&cfg.watch_dir)),
                "取り込み元をフォルダー選択から指定してください。"
            );
        }
        let startup = prev.start_at_login;
        if self.mode == Mode::Desktop && cfg.start_at_login != startup {
            self.host.startup(cfg.start_at_login)?;
        }
        if cfg.user != prev.user
            || cfg.aliases != prev.aliases
            || cfg.organization != prev.organization
        {
            for s in &mut self.w.sources {
                s.latest.clear();
                s.coverage = "refresh".into();
                s.reason = "ユーザー設定が変わりました。再取得してください。".into();
            }
        }
        self.w.config = cfg;
        self.w.prune(now());
        self.w.log("設定", "保存しました。", "");
        self.w.revision += 1;
        if let Err(e) = self.store.save(&self.w, Some(&key)) {
            if self.mode == Mode::Desktop && self.w.config.start_at_login != startup {
                let _ = self.host.startup(startup);
            }
            return Err(e);
        }
        self.chosen.clear();
        self.token = key;
        Ok(json!({"cleared":changed&&!has_new}))
    }
}
