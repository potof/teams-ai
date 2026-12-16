//! Stdio adapter for tools/lab.mjs. Built with --no-default-features --features
//! lab. Never packaged with the Windows desktop distribution.
use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use std::{
    io::{self, BufRead, Write},
    sync::Arc,
    time::Duration,
};
use teams_assist::{
    browser::{Download, Host},
    engine::Mode,
    service::Service,
    storage::Store,
};

struct Fixture;
fn output(v: Value) -> Result<()> {
    let mut out = io::stdout().lock();
    serde_json::to_writer(&mut out, &v)?;
    out.write_all(b"\n")?;
    out.flush()?;
    Ok(())
}
fn receive() -> Result<Option<Value>> {
    let mut line = String::new();
    if io::stdin().lock().read_line(&mut line)? == 0 {
        return Ok(None);
    }
    Ok(Some(serde_json::from_str(&line)?))
}
fn exchange(v: Value) -> Result<Value> {
    output(v)?;
    let reply = receive()?.context("fixture stopped")?;
    if reply["error"].is_string() {
        bail!("模擬画面を操作できませんでした。")
    }
    Ok(reply["result"].clone())
}
impl Host for Fixture {
    fn evaluate(&self, expression: &str) -> Result<Value> {
        exchange(json!({"event":"evaluate","expression":expression}))
    }
    fn wait(&self, ms: u64) {
        std::thread::sleep(Duration::from_millis(ms / 14))
    }
    fn begin_download(&self) -> Result<()> {
        exchange(json!({"event":"begin"}))?;
        Ok(())
    }
    fn take_download(&self) -> Result<Option<Download>> {
        let result = exchange(json!({"event":"download"}))?;
        Ok(result.as_str().map(|v| Download {
            ext: "vtt".into(),
            data: v.as_bytes().to_vec(),
        }))
    }
}
fn main() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let service = Service::new(
        Store::ephemeral()?,
        temp.path().to_owned(),
        Arc::new(Fixture),
        if std::env::args().any(|a| a == "--check-teams") {
            Mode::Check
        } else {
            Mode::Lab
        },
    )?;
    output(json!({"event":"ready"}))?;
    while let Some(req) = receive()? {
        let result = if req["op"] == "tick" {
            service.tick().map(|_| Value::Null)
        } else {
            service.call(req)
        };
        output(match result {
            Ok(v) => json!({"result":v}),
            Err(e) => json!({"error":e.to_string()}),
        })?;
    }
    Ok(())
}
