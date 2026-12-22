//! Serialize external operations, but serve state reads and cancellation even
//! when the WebView or a model is slow. There is one scheduler per process.
use crate::{
    browser::Host,
    engine::{Engine, Mode},
    storage::Store,
};
use anyhow::{anyhow, ensure, Context, Result};
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex, RwLock,
    },
};

struct Sessions {
    real: Engine,
    demo: Option<Engine>,
}
impl Sessions {
    fn engine(&mut self) -> &mut Engine {
        self.demo.as_mut().unwrap_or(&mut self.real)
    }
    fn run(&mut self, req: Value) -> Result<Value> {
        let demo = self.demo.is_some();
        if let Some(expected) = req["demo"].as_bool() {
            ensure!(
                demo == expected,
                "利用モードが変わりました。画面を更新してください。"
            );
        }
        match req["op"].as_str() {
            Some("demo") => {
                ensure!(self.real.mode != Mode::Check, "読み取りテスト専用です。");
                let entering = req["enabled"] == true;
                let docked = self.engine().docked;
                self.real.dismiss();
                if entering {
                    let mut sample = self.real.demo()?;
                    if docked {
                        self.real.execute(json!({"op":"dock","enabled":false}))?;
                        sample.docked = true;
                    }
                    self.demo = Some(sample);
                } else {
                    if docked {
                        self.real.execute(json!({"op":"dock","enabled":true}))?;
                    }
                    self.demo = None;
                }
                Ok(Value::Null)
            }
            Some("toggle_pause") => {
                let engine = self.engine();
                engine.execute(json!({"op":"pause","paused":!engine.w.paused}))
            }
            _ => self.engine().execute(req),
        }
    }
}
/// Minimal data for the notification area. No chat names or message content.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Activity {
    pub unseen: usize,
    pub replies: usize,
    pub due: usize,
    pub follow_up: usize,
    pub problem: bool,
    pub mode: &'static str,
}

#[derive(Clone)]
pub struct Service {
    inner: Arc<Mutex<Sessions>>,
    cache: Arc<RwLock<Value>>,
    stop: Arc<AtomicBool>,
    busy: Arc<AtomicBool>,
    lab: bool,
}
struct Guard(Arc<AtomicBool>);
impl Drop for Guard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst)
    }
}

impl Service {
    pub fn new(store: Store, root: PathBuf, host: Arc<dyn Host>, mode: Mode) -> Result<Self> {
        let stop = Arc::new(AtomicBool::new(false));
        let real = Engine::new(store, root, host, stop.clone(), mode)?;
        let mut view = real.public();
        view["epoch"] = json!(1);
        view["lab"] = json!(mode == Mode::Lab);
        Ok(Self {
            inner: Arc::new(Mutex::new(Sessions { real, demo: None })),
            cache: Arc::new(RwLock::new(view)),
            stop,
            busy: Arc::new(AtomicBool::new(false)),
            lab: mode == Mode::Lab,
        })
    }
    fn lock_error() -> anyhow::Error {
        anyhow!("内部処理を継続できません。アプリを再起動してください。")
    }
    pub fn cancel(&self) {
        self.stop.store(true, Ordering::SeqCst);
    }
    fn active(&self) -> Guard {
        self.stop.store(false, Ordering::SeqCst);
        self.busy.store(true, Ordering::SeqCst);
        Guard(self.busy.clone())
    }
    fn update(&self, engine: &Engine) -> Result<()> {
        let mut next = engine.public();
        let mut lock = self.cache.write().map_err(|_| Self::lock_error())?;
        next["epoch"] = json!(lock["epoch"].as_u64().unwrap_or(0) + 1);
        next["lab"] = json!(self.lab);
        *lock = next;
        Ok(())
    }
    pub fn call(&self, req: Value) -> Result<Value> {
        let op = req["op"].as_str().context("操作の種類がありません。")?;
        if op == "state" {
            let current = self.cache.read().map_err(|_| Self::lock_error())?;
            let mut value = if req["since"] == current["epoch"] {
                json!({"unchanged":true})
            } else {
                current.clone()
            };
            value["busy"] = json!(self.busy.load(Ordering::SeqCst));
            return Ok(value);
        }
        let interrupt =
            matches!(op, "pause" | "toggle_pause") || op == "teams" && req["visible"] == true;
        if interrupt {
            self.cancel();
        }
        let mut sessions = if interrupt {
            self.inner.lock().map_err(|_| Self::lock_error())?
        } else {
            self.inner
                .try_lock()
                .map_err(|_| anyhow!("処理中です。完了後にもう一度お試しください。"))?
        };
        let _busy = self.active();
        let result = sessions.run(req);
        self.update(sessions.engine())?;
        result
    }
    pub fn activity(&self) -> Option<Activity> {
        // A long scan should not block a tray refresh.
        let mut sessions = self.inner.try_lock().ok()?;
        if sessions.demo.is_some() {
            return Some(Activity {
                unseen: 0,
                replies: 0,
                due: 0,
                follow_up: 0,
                problem: false,
                mode: "サンプル",
            });
        }
        let engine = sessions.engine();
        let w = &engine.w;
        let mode = if engine.manual {
            "Teams を操作中"
        } else if w.paused {
            "一時停止中"
        } else if engine.observing() {
            "表示範囲を監視"
        } else if w.config.automatic {
            "自動確認中"
        } else {
            "手動確認"
        };
        let today = crate::model::local(crate::model::now())
            .date_naive()
            .to_string();
        let due = |value: &str| value.get(..10).is_some_and(|day| day <= today.as_str());
        Some(Activity {
            mode,
            due: w
                .tasks
                .iter()
                .filter(|task| !task.done && due(&task.due))
                .count(),
            follow_up: w
                .items
                .iter()
                .filter(|it| {
                    it.kind == "waiting"
                        && it.status == "open"
                        && (!it.response.is_empty() || due(&it.follow_up))
                })
                .count(),
            unseen: w.review_count(),
            replies: w
                .items
                .iter()
                .filter(|it| {
                    it.kind != "waiting"
                        && matches!(it.status.as_str(), "open" | "unknown" | "sending")
                })
                .count(),
            problem: !w.last_error.is_empty()
                || w.deliveries.iter().any(|d| d.state == "unknown")
                || w.sources
                    .iter()
                    .any(|s| s.enabled && !matches!(s.coverage.as_str(), "ok" | "initial")),
        })
    }
    pub fn tick(&self) -> Result<()> {
        let Ok(mut sessions) = self.inner.try_lock() else {
            return Ok(());
        };
        let engine = sessions.engine();
        if engine.maintenance()? {
            self.update(engine)?;
        }
        if engine.observing() {
            let _busy = self.active();
            engine.observe();
            self.update(engine)?;
        }
        if engine.scheduled() {
            let _busy = self.active();
            let op = if engine.mode == Mode::Desktop || engine.docked {
                "watch_files"
            } else {
                "sync"
            };
            let result = engine.execute(json!({"op":op}));
            self.update(engine)?;
            result?;
        }
        Ok(())
    }
}
