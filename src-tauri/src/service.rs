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
                self.real.dismiss();
                self.demo = if req["enabled"] == true {
                    Some(self.real.demo()?)
                } else {
                    None
                };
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
    pub fn tick(&self) -> Result<()> {
        let Ok(mut sessions) = self.inner.try_lock() else {
            return Ok(());
        };
        let engine = sessions.engine();
        if engine.maintenance()? {
            self.update(engine)?;
        }
        if engine.scheduled() {
            let _busy = self.active();
            let result = engine.execute(json!({"op":"sync"}));
            self.update(engine)?;
            result?;
        }
        Ok(())
    }
}
