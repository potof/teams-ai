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
    let mut today = false;
    for _ in 0..60 {
        if !today {
            let next=evaluate(ui,"(()=>{const el=document.querySelector('.day-main .reply-day');if(!el?.textContent.includes('移行計画の共有時間について'))return {ok:false}; el.click();return {ok:true}})()")?;
            today = next["ok"] == true;
        }
        let result = evaluate(ui,
            "({sample:document.querySelector('.topdetail h2')?.textContent.includes('移行計画の共有時間について')===true})")?;
        if today && result["sample"] == true {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(180));
    }
    anyhow::bail!("viewer sample workspace");
}

pub(super) fn split(ui: &Webview<Wry>) -> Result<()> {
    let ok = evaluate(
        ui,
        r#"(()=>{const b=document.querySelector('aside [title="Teams と分割表示"]');b?.click();return {ok:!!b}})()"#,
    )?;
    ensure!(ok["ok"] == true, "split button");
    for _ in 0..50 {
        let status = evaluate(
            ui,
            r#"(()=>{const r=document.querySelector('.desk-sample')?.getBoundingClientRect();return {ok:!!r && r.width>innerWidth/2 && r.y===112 && document.querySelectorAll('.desk-section').length===3}})()"#,
        )?;
        if status["ok"] == true {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(150));
    }
    anyhow::bail!("split layout")
}

pub(super) fn shortcut(ui: &Webview<Wry>) -> Result<()> {
    for _ in 0..45 {
        let visible = evaluate(
            ui,
            "({count:document.querySelectorAll('dialog[open] .review-row').length})",
        )?;
        if visible["count"].as_u64().unwrap_or_default() > 0 {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(150));
    }
    anyhow::bail!("viewer tray shortcut")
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
    let diagnosis = run("diagnose", json!({}))?;
    let counts = &diagnosis["counts"];
    ensure!(
        counts["messages"] == 3
            && counts["stable"] == 3
            && counts["accountKnown"] == 1
            && counts["keyKnown"] == 1
            && counts
                .as_object()
                .is_some_and(|d| d.values().all(|v| v.is_i64()))
            && diagnosis.as_object().is_some_and(|d| d.len() == 1),
        "counts-only diagnostic"
    );
    let page = read()?;
    ensure!(
        page.identity.verified() && page.messages.len() == 3 && page.messages[1].mine,
        "hidden WebView2 read"
    );
    let badges = run("observe", json!({"allowed":[]}))?;
    let observed = run("observe", json!({"allowed":[page.identity]}))?;
    ensure!(
        badges["page"].is_null()
            && badges["signals"]["rows"] == 2
            && observed["page"]["messages"]
                .as_array()
                .is_some_and(|m| m.len() == 3),
        "passive observation"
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
