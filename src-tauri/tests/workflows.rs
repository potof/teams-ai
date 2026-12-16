use anyhow::{bail, Result};
use serde_json::{json, Value};
use std::{
    fs,
    sync::{Arc, Mutex},
};
use teams_assist::{
    browser::{Host, Page},
    engine::Mode,
    model::*,
    service::Service,
    storage::Store,
};

#[derive(Default)]
struct Ui {
    calls: Mutex<Vec<String>>,
    page: Mutex<Option<Page>>,
    disconnect: Mutex<bool>,
}
impl Ui {
    fn set(&self, id: &str, text: &str) {
        let mut page = self.page.lock().unwrap();
        let current = page.get_or_insert(Page {
            identity: Identity {
                account: "鈴木 遥".into(),
                tenant: "テスト".into(),
                key: "chat1".into(),
                title: "開発".into(),
                channel: false,
            },
            start: true,
            end: true,
            partial: false,
            messages: vec![],
        });
        current.messages.push(Message {
            id: id.into(),
            text: text.into(),
            author: "佐藤".into(),
            stable: true,
            time: "2026-12-16T09:30:00+09:00".into(),
            ..Default::default()
        })
    }
    fn count(&self, op: &str) -> usize {
        self.calls
            .lock()
            .unwrap()
            .iter()
            .filter(|s| s.as_str() == op)
            .count()
    }
}
impl Host for Ui {
    fn evaluate(&self, expr: &str) -> Result<Value> {
        let (_, args) = expr.rsplit_once("\n(").unwrap();
        let v: Value = serde_json::from_str(args.trim_end_matches(')'))?;
        let op = v["op"].as_str().unwrap();
        self.calls.lock().unwrap().push(op.into());
        match op {
            "read" => Ok(json!({"page":self.page.lock().unwrap().as_ref().unwrap()})),
            "send" if *self.disconnect.lock().unwrap() => bail!("offline"),
            "activate" | "compose" | "send" => Ok(json!({"ok":true})),
            _ => bail!("unexpected op"),
        }
    }
    fn wait(&self, _: u64) {}
}
fn service() -> (tempfile::TempDir, Service, Arc<Ui>) {
    let host = Arc::new(Ui::default());
    let dir = tempfile::tempdir().unwrap();
    let service = Service::new(
        Store::ephemeral().unwrap(),
        dir.path().into(),
        host.clone(),
        Mode::Lab,
    )
    .unwrap();
    (dir, service, host)
}
fn state(s: &Service) -> Value {
    s.call(json!({"op":"state"})).unwrap()
}
fn register(s: &Service, host: &Ui) -> Result<Value> {
    let mut cfg = state(s)["w"]["config"].clone();
    cfg["user"] = json!("鈴木 遥");
    cfg["aliases"] = json!(["鈴木"]);
    cfg["allow_posting"] = true.into();
    cfg["automatic"] = true.into();
    s.call(json!({"op":"config","config":cfg}))?;
    host.set("a", "鈴木さん、金曜日までに共有をお願いできますか？");
    s.call(json!({"op":"teams","visible":true}))?;
    let view = s.call(json!({"op":"inspect"}))?;
    s.call(json!({"op":"register","enabled":true,"identity":view["identity"]}))?;
    Ok(state(s)["w"]["items"][0]["id"].clone())
}
#[test]
fn background_never_writes_and_cannot_interfere_with_review() -> Result<()> {
    let (_dir, s, h) = service();
    let id = register(&s, &h)?;
    let preview = s.call(json!({"op":"prepare","id":id,"mode":"reply","text":"了解しました。"}))?;
    let reads = h.count("read");
    s.tick()?;
    assert_eq!(reads, h.count("read"));
    assert_eq!(h.count("compose"), 0);
    h.set("b", "変更になりました。");
    assert!(s
        .call(json!({"op":"confirm","nonce":preview["nonce"],"approved":true}))
        .is_err());
    assert_eq!(h.count("compose"), 0);
    assert!(s
        .call(json!({"op":"confirm","nonce":preview["nonce"],"approved":true}))
        .is_err());
    s.tick()?;
    assert_eq!(state(&s)["w"]["sources"][0]["count"], 1);
    assert_eq!(h.count("send"), 0);
    assert_eq!(state(&s)["w"]["items"].as_array().unwrap().len(), 1);
    Ok(())
}
#[test]
fn unknown_result_never_resends() -> Result<()> {
    let (_dir, s, h) = service();
    let id = register(&s, &h)?;
    *h.disconnect.lock().unwrap() = true;
    let op = json!({"op":"prepare","id":id,"mode":"reply","text":"確認します。"});
    let first = s.call(op.clone())?;
    let confirm = json!({"op":"confirm","nonce":first["nonce"],"approved":true});
    let result = s.call(confirm.clone())?;
    assert_eq!(result["state"], "unknown");
    assert!(s.call(confirm).is_err());
    assert!(s.call(op.clone()).is_err());
    s.tick()?;
    let w = &state(&s)["w"];
    assert_eq!(w["items"][0]["status"], "unknown");
    s.call(json!({"op":"resolve","id":w["deliveries"][0]["id"],"sent":true}))?;
    assert_eq!(state(&s)["w"]["items"][0]["status"], "done");
    s.call(json!({"op":"item","id":id,"action":"open"}))?;
    assert!(s.call(op).is_err());
    assert_eq!(h.count("send"), 1);
    Ok(())
}
#[test]
fn manual_mode_stops_scheduling_and_gap_does_not_advance_anchor() -> Result<()> {
    let (_dir, s, h) = service();
    register(&s, &h)?;
    s.call(json!({"op":"teams","visible":true}))?;
    let reads = h.count("read");
    s.tick()?;
    assert_eq!(h.count("read"), reads);
    s.call(json!({"op":"teams","visible":false}))?;
    h.page.lock().unwrap().as_mut().unwrap().messages.clear();
    h.set("b", "別の発言");
    s.tick()?;
    let src = &state(&s)["w"]["sources"][0];
    assert_eq!(src["anchor"], "a");
    assert_eq!(src["coverage"], "gap");
    s.call(json!({"op":"source","id":src["id"],"action":"baseline"}))?;
    s.call(json!({"op":"sync"}))?;
    assert_eq!(state(&s)["w"]["sources"][0]["anchor"], "b");
    Ok(())
}
#[test]
fn tasks_keep_distinct_origins_and_demo_is_isolated() -> Result<()> {
    let (_dir, s, h) = service();
    s.call(json!({"op":"demo","enabled":true}))?;
    let create =
        json!({"op":"task","action":"create","title":"移行計画を更新して共有する","origin":"r1"});
    let r = s.call(create)?;
    assert_eq!(r["duplicate"], "t0");
    s.call(json!({"op":"task","action":"link","id":"t0","origin":"r1"}))?;
    assert_eq!(
        state(&s)["w"]["tasks"][0]["origins"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
    let preview =
        s.call(json!({"op":"prepare","id":"r0","mode":"reply","text":"承知しました。"}))?;
    let result = s.call(json!({"op":"confirm","nonce":preview["nonce"],"approved":true}))?;
    assert_eq!(result["state"], "confirmed");
    assert_eq!(h.count("send"), 0);
    s.call(json!({"op":"demo","enabled":false}))?;
    assert!(state(&s)["w"]["tasks"].as_array().unwrap().is_empty());
    assert!(state(&s)["w"]["deliveries"].as_array().unwrap().is_empty());
    assert!(s.call(json!({"op":"sync","demo":true})).is_err());
    Ok(())
}
#[test]
fn markdown_revisions_and_redacted_state() -> Result<()> {
    let (_dir, s, _h) = service();
    let mut cfg = state(&s)["w"]["config"].clone();
    cfg["endpoint"] = json!("http://127.0.0.1:11111/v1");
    s.call(json!({"op":"config","config":cfg,"key":"private-token"}))?;
    let current = state(&s);
    assert!(!current.to_string().contains("private-token"));
    assert_eq!(current["has_key"], true);
    cfg["endpoint"] = json!("http://127.0.0.1:11112/v1");
    s.call(json!({"op":"config","config":cfg}))?;
    assert_eq!(state(&s)["has_key"], false);
    let file = json!({"op":"begin_import","filename":"2026-12-16_0930_開発定例.vtt","content":"WEBVTT\n\n00:00:13.000 --> 00:00:17.000\n<v 鈴木>木曜日に対応します。</v>"});
    let hint = s.call(file.clone())?;
    let op = json!({"op":"import","title":hint["title"],"started":hint["started"]});
    let result = s.call(op.clone())?;
    assert_eq!(result["duplicate"], false);
    let first = &state(&s)["w"]["notes"][0];
    let path = first["path"].as_str().unwrap();
    assert!(path.ends_with("2026-12-16_0930_開発定例.md"));
    assert!(fs::read_to_string(path)?.contains("2026-12-17"));
    fs::write(path, "本人の追記")?;
    s.call(file)?;
    assert_eq!(s.call(op)?["duplicate"], true);
    s.call(json!({"op":"edit_note","id":result["id"],"text":"# 改訂版"}))?;
    assert_eq!(fs::read_to_string(path)?, "本人の追記");
    assert_eq!(state(&s)["w"]["notes"][0]["revision"], 2);
    Ok(())
}
