//! Private, offline-only checks for --self-test. No IPC route reaches this
//! module. The child is a fresh about:blank WebView with navigation denied.
use super::native::evaluate;
use crate::browser::{self, Page};
use anyhow::{ensure, Result};
use serde_json::{json, Value};
use std::{path::Path, thread, time::Duration};
use tauri::{Webview, Wry};

pub(super) fn sample(ui: &Webview<Wry>) -> Result<()> {
    let click = evaluate(ui,
        "(()=>{const el=document.querySelector('.welcome .tour button'); el?.click(); return {clicked:!!el}})()")?;
    ensure!(click["clicked"] == true, "viewer sample control");
    for _ in 0..60 {
        let result = evaluate(ui,
            "({sample:document.querySelector('.topdetail h2')?.textContent.includes('移行計画の共有時間について')===true})")?;
        if result["sample"] == true {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(180));
    }
    anyhow::bail!("viewer sample workspace");
}

pub(super) fn conversation(child: &Webview<Wry>, root: &Path) -> Result<()> {
    ensure!(
        child.label() == "offline-check" && child.url()?.as_str() == "about:blank",
        "fixture origin"
    );
    // Reuse the same synthetic conversation as the Linux Chromium integration
    // tests. All event handlers are local and there is no real send endpoint.
    let html = json!(include_str!("../../../tests/fixtures/teams.html"));
    let view = evaluate(child, &format!(
        "(()=>{{ if(location.href!=='about:blank')return {{}};document.open();document.write({html});document.close();return {{rows:document.querySelectorAll('article').length}} }})()"
    ))?;
    ensure!(view["rows"] == 3, "fixture document");

    let settings = browser::selectors(&root.join("policy"))?;
    let run = |op: &str, mut input: Value| -> Result<Value> {
        input["op"] = json!(op);
        input["names"] = json!(["鈴木遥"]);
        input["user"] = json!("鈴木 遥");
        input["s"] = settings.clone();
        evaluate(
            child,
            &format!(
                "{}(location.href==='about:blank')\n({input})",
                browser::ADAPTER
            ),
        )
    };
    let read = || -> Result<Page> {
        Ok(serde_json::from_value(
            run("read", json!({}))?["page"].take(),
        )?)
    };
    let page = read()?;
    ensure!(
        page.identity.verified() && page.messages.len() == 3 && page.messages[1].mine,
        "hidden WebView2 read"
    );
    let body = "承知しました。確認します。";
    let mut request = json!({"expected":page.identity,"target":page.messages[2].id,"text":body,"guard":page.guard()});
    ensure!(
        run("compose", request.clone())?["ok"] == true,
        "hidden WebView2 draft"
    );
    evaluate(
        child,
        "(()=>{window.addMessage('確認者','新着です。');return {}})()",
    )?;
    ensure!(
        run("send", request.clone())?["error"] == "changed"
            && evaluate(child, "({count:window.sent.length})")?["count"] == 0,
        "changed message guard"
    );
    request["guard"] = read()?.guard();
    ensure!(run("send", request)?["ok"] == true, "fixture send");
    let delivered = read()?;
    ensure!(
        delivered.messages.len() == 5
            && delivered.messages[4].mine
            && delivered.messages[4].text == body
            && evaluate(child, "({count:window.sent.length})")?["count"] == 1,
        "fixture receipt"
    );
    Ok(())
}
