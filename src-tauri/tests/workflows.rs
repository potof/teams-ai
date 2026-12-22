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
    cold: Mutex<bool>,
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
    fn restart_signin(&self) -> Result<()> {
        self.calls.lock().unwrap().push("retry".into());
        Ok(())
    }
    fn ensure_view(&self) -> Result<bool> {
        Ok(std::mem::take(&mut *self.cold.lock().unwrap()))
    }
    fn evaluate(&self, expr: &str) -> Result<Value> {
        let (_, args) = expr.rsplit_once("\n(").unwrap();
        let v: Value = serde_json::from_str(args.trim_end_matches(')'))?;
        let op = v["op"].as_str().unwrap();
        self.calls.lock().unwrap().push(op.into());
        match op {
            "loaded" => Ok(json!({"ready":self.count("loaded")>=3})),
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

#[test]
fn scheduled_folder_is_idempotent_but_retains_repeated_meeting_dates() -> Result<()> {
    use std::time::{Duration, SystemTime};
    let temp = tempfile::tempdir()?;
    let dir = temp.path().join("transcripts");
    fs::create_dir_all(&dir)?;
    let mut w = Workspace::default();
    w.config.watch_dir = dir.to_string_lossy().to_string();
    w.config.automatic = true;
    let mut db = Store::ephemeral()?;
    db.save(&w, None)?;
    let ui = Arc::new(Ui::default());
    let s = Service::new(db, temp.path().into(), ui.clone(), Mode::Lab)?;
    let raw = include_str!("../../tests/fixtures/meeting.vtt");
    let put = |name: &str, data: &str| -> Result<()> {
        let path = dir.join(name);
        fs::write(&path, data)?;
        fs::OpenOptions::new()
            .write(true)
            .open(&path)?
            .set_modified(SystemTime::now() - Duration::from_secs(8))?;
        Ok(())
    };
    put("2025-05-14_0930_開発定例.vtt", raw)?;
    put("2025-05-21_0930_開発定例.vtt", raw)?;
    put("~document.docx", "not a document")?;
    put("outside.txt", "not a meeting")?;
    let recent = dir.join("recent.vtt");
    fs::write(&recent, raw)?;
    fs::OpenOptions::new()
        .write(true)
        .open(&recent)?
        .set_modified(SystemTime::now() + Duration::from_secs(60))?;
    s.tick()?;
    let w = &state(&s)["w"];
    assert_eq!(w["notes"].as_array().unwrap().len(), 2);
    assert_ne!(w["notes"][0]["started"], w["notes"][1]["started"]);
    assert_eq!(w["last_error"], "");
    assert!(w.get("import_hashes").is_none());
    assert_eq!(s.call(json!({"op":"sync"}))?["notes"], 0);
    put(
        "2025-05-14_0930_開発定例.vtt",
        &raw.replace("金曜日", "来週金曜日"),
    )?;
    assert_eq!(s.call(json!({"op":"sync"}))?["notes"], 1);
    assert_eq!(state(&s)["w"]["notes"][0]["revision"], 2);
    assert_eq!(ui.count("read"), 0);
    Ok(())
}
#[test]
fn retention_ages_messages_and_activity_without_dropping_unknowns_or_tasks() {
    let t = now();
    let mut w = Workspace::default();
    let old = t - 93 * DAY;
    w.sources.push(Source {
        id: "s".into(),
        messages: vec![
            Message {
                id: "old".into(),
                seen: t - 31 * DAY,
                ..Default::default()
            },
            Message {
                id: "current".into(),
                seen: t,
                ..Default::default()
            },
        ],
        changes: vec!["old".into(), "current".into()],
        ..Default::default()
    });
    w.items.push(Item {
        id: "x".into(),
        source: "s".into(),
        message: "old".into(),
        updated: t - 45 * DAY,
        ..Default::default()
    });
    w.items.push(Item {
        id: "y".into(),
        source: "s".into(),
        message: "current".into(),
        updated: t,
        status: "held".into(),
        snooze_until: t - 5,
        ..Default::default()
    });
    w.items.push(Item {
        id: "z".into(),
        updated: old,
        status: "done".into(),
        ..Default::default()
    });
    w.items.push(Item {
        id: "pending".into(),
        updated: old,
        status: "sending".into(),
        ..Default::default()
    });
    w.tasks.push(Task {
        created: old,
        ..Default::default()
    });
    w.notes.push(Note {
        created: old,
        ..Default::default()
    });
    w.deliveries.push(Delivery {
        ts: old,
        state: "sending".into(),
        pending_text: "確認用".into(),
        ..Default::default()
    });
    w.deliveries.push(Delivery {
        ts: old,
        state: "confirmed".into(),
        ..Default::default()
    });
    w.audit.push(Audit {
        ts: old,
        ..Default::default()
    });
    w.recover();
    w.prune(t);
    assert_eq!(w.items.len(), 3);
    assert!(w.items[0].stale);
    assert_eq!(w.items[1].status, "open");
    assert_eq!(w.items[2].status, "unknown");
    assert_eq!(w.deliveries.len(), 1);
    assert_eq!(w.deliveries[0].pending_text, "確認用");
    assert_eq!(w.sources[0].changes, ["current"]);
    assert!(w.audit.is_empty());
    assert_eq!((w.tasks.len(), w.notes.len()), (1, 1));
}

#[test]
fn invalid_rules_do_not_lose_unprocessed_requests() -> Result<()> {
    let (dir, s, h) = service();
    register(&s, &h)?;
    h.set("new", "鈴木さん、次の発注もお願いします。");
    let config = dir.path().join("config/automation.toml");
    let original = fs::read(&config)?;
    fs::write(&config, "[invalid")?;
    assert_eq!(s.call(json!({"op":"sync"}))?["failed"], 1);
    assert_eq!(state(&s)["w"]["sources"][0]["anchor"], "a");
    fs::write(&config, original)?;
    assert_eq!(s.call(json!({"op":"sync"}))?["count"], 1);
    let view = state(&s);
    assert_eq!(view["w"]["sources"][0]["changes"], json!(["new"]));
    assert_eq!(view["w"]["items"][0]["message"], "new");
    assert_eq!(s.call(json!({"op":"sync"}))?["count"], 0);
    Ok(())
}

#[test]
fn reviewing_a_snapshot_leaves_new_arrivals_and_later_edits_unseen() -> Result<()> {
    let (_dir, s, h) = service();
    let item = register(&s, &h)?;
    h.set("b", "これは確認用のお知らせです。");
    s.call(json!({"op":"sync"}))?;
    let before = state(&s);
    let messages = &before["w"]["sources"][0]["messages"];
    let review = json!({"op":"review","versions":[messages[0]["review"], messages[1]["review"]]});
    assert_eq!(s.activity().unwrap().unseen, 2);
    assert_eq!(s.call(json!({"op":"sync"}))?["count"], 0);
    assert_eq!(state(&s)["review_count"], 2);
    h.page.lock().unwrap().as_mut().unwrap().messages[1].text = "お知らせの訂正です。".into();
    h.set("c", "確認中です。");
    s.call(json!({"op":"sync"}))?;
    assert_eq!(s.call(review.clone())?["count"], 1);
    assert!(s.call(review).is_err());
    let current = state(&s);
    assert_eq!(current["review_count"], 2);
    let messages = &current["w"]["sources"][0]["messages"];
    assert_eq!(messages[0]["review"], "");
    assert_ne!(messages[1]["review"], "");
    assert_ne!(messages[2]["review"], "");
    assert_eq!(current["w"]["items"][0]["id"], item);
    assert_eq!(current["w"]["items"][0]["status"], "open");
    s.call(json!({"op":"sync"}))?;
    assert_eq!(s.activity().unwrap().unseen, 2);
    assert_eq!(s.activity().unwrap().replies, 1);
    assert_eq!(h.count("send"), 0);
    Ok(())
}

#[test]
fn reviewed_items_do_not_reappear_on_refresh_and_own_messages_stay_out() -> Result<()> {
    let (_dir, s, h) = service();
    let item = register(&s, &h)?;
    assert_eq!(s.activity().unwrap().unseen, 1);
    s.call(json!({"op":"item","id":item,"action":"done"}))?;
    h.set("mine", "了解しました。");
    h.page.lock().unwrap().as_mut().unwrap().messages[1].mine = true;
    s.call(json!({"op":"sync"}))?;
    assert_eq!(state(&s)["review_count"], 0);
    h.page.lock().unwrap().as_mut().unwrap().messages[0].text = "期限が更新されています。".into();
    s.call(json!({"op":"sync"}))?;
    assert_eq!(s.activity().unwrap().unseen, 1);
    s.call(json!({"op":"item","id":item,"action":"ignored"}))?;
    assert_eq!(s.activity().unwrap().unseen, 1);
    Ok(())
}

#[test]
fn scheduled_sync_waits_for_a_cold_session_without_repeated_activation() -> Result<()> {
    let (_dir, s, h) = service();
    register(&s, &h)?;
    *h.cold.lock().unwrap() = true;
    s.tick()?;
    assert_eq!(h.count("loaded"), 3);
    assert_eq!(h.count("activate"), 1);
    s.call(json!({"op":"sync"}))?;
    assert_eq!(h.count("loaded"), 3);
    assert_eq!(h.count("activate"), 2);
    assert_eq!(h.count("compose"), 0);
    Ok(())
}

#[test]
fn manual_task_prefill_is_read_only_and_pinning_checks_the_exact_version() -> Result<()> {
    let (_dir, s, h) = service();
    register(&s, &h)?;
    h.set("b", "明日の午後3時に作業場所を変更します。");
    s.call(json!({"op":"sync"}))?;
    let before = state(&s);
    let source = &before["w"]["sources"][0];
    let input = json!({"op":"task_prefill","id":source["id"],"expected":source["messages"][1]});
    let form = s.call(input.clone())?;
    assert_eq!(form["origin"], "");
    assert_eq!(form["suggestion"]["due"], "2026-12-17T15:00");
    assert_eq!(before["w"], state(&s)["w"]);
    let mut create = json!({"op":"task","action":"create","raw":form["raw"],"review":true,"title":"作業場所を周知する"});
    h.page.lock().unwrap().as_mut().unwrap().messages[1].text = "変更は中止です。".into();
    s.call(json!({"op":"sync"}))?;
    assert!(s.call(input).is_err());
    let edited = state(&s);
    assert!(s.call(create.clone()).is_err());
    assert_eq!(state(&s)["w"], edited["w"]);
    let new=s.call(json!({"op":"task_prefill","id":source["id"],"expected":edited["w"]["sources"][0]["messages"][1]}))?;
    create["raw"] = new["raw"].clone();
    create["title"] = json!("中止を関係者に連絡する");
    let mut old_review = create.clone();
    old_review["raw"]["review"] = form["raw"]["review"].clone();
    assert!(s.call(old_review).is_err());
    assert_eq!(state(&s)["w"], edited["w"]);
    let done = s.call(create.clone())?;
    let saved = state(&s);
    assert_eq!(
        saved["w"]["tasks"][0]["origins"][0],
        saved["w"]["items"][0]["id"]
    );
    assert_eq!(saved["w"]["items"][0]["status"], "done");
    assert_eq!(saved["review_count"], 1);
    assert_eq!(s.activity().unwrap().replies, 1);
    assert_eq!(s.call(create)?["duplicate"], done["id"]);
    assert_eq!(h.count("send"), 0);
    Ok(())
}

#[test]
fn selected_candidates_mix_notes_and_chat_and_roll_back_together() -> Result<()> {
    let (_dir, s, h) = service();
    s.call(json!({"op":"demo","enabled":true}))?;
    let before = state(&s);
    let candidates = before["candidates"].as_array().unwrap();
    assert_eq!(candidates.len(), 5);
    let chat = &candidates.iter().find(|c| c["origin"] == "r1").unwrap()["key"];
    let meeting = &candidates.iter().find(|c| c["origin"] == "n3").unwrap()["key"];
    assert!(candidates
        .iter()
        .all(|c| c["origin"] != "r0" && c["origin"] != "n0"));
    for keys in [
        json!([]),
        json!([chat, "stale-key"]),
        json!([chat, chat]),
        json!(vec![chat; 51]),
    ] {
        assert!(s.call(json!({"op":"task_batch","keys":keys})).is_err());
        assert_eq!(state(&s)["w"], before["w"]);
    }
    let req = json!({"op":"task_batch","keys":[chat,meeting]});
    s.call(json!({"op":"candidate","key":meeting,"hidden":true}))?;
    assert!(s.call(req.clone()).is_err());
    assert_eq!(before["w"]["tasks"], state(&s)["w"]["tasks"]);
    s.call(json!({"op":"candidate","key":meeting,"hidden":false}))?;
    let ids = s.call(req.clone())?;
    let done = state(&s);
    assert_eq!(ids["ids"].as_array().unwrap().len(), 2);
    assert_eq!(done["w"]["tasks"][0]["origins"], json!(["n3"]));
    assert_eq!(done["w"]["tasks"][0]["requester"], "リリース判定会");
    assert_eq!(done["w"]["tasks"][1]["origins"], json!(["r1"]));
    assert_eq!(done["w"]["tasks"][1]["due"], "2026-12-16");
    assert_eq!(done["w"]["tasks"][1]["group"], "開発チーム");
    assert_eq!(done["w"]["items"], before["w"]["items"]);
    assert_eq!(done["candidates"].as_array().unwrap().len(), 3);
    assert!(s.call(req).is_err());
    assert_eq!(done["w"], state(&s)["w"]);
    assert_eq!(h.count("send"), 0);
    Ok(())
}

#[test]
fn changes_to_suggestions_and_new_revisions_invalidate_previous_choices() -> Result<()> {
    let (_dir, s, _h) = service();
    s.call(json!({"op":"demo","enabled":true}))?;
    let first = state(&s);
    let list = first["candidates"].as_array().unwrap();
    let chat = list.iter().find(|c| c["origin"] == "r1").unwrap();
    let note = list.iter().find(|c| c["origin"] == "n3").unwrap();
    s.call(json!({"op":"task","action":"create","title":chat["suggestion"]["title"]}))?;
    let second = state(&s);
    let duplicate = second["candidates"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["origin"] == "r1")
        .unwrap();
    assert_eq!(duplicate["duplicate"], second["w"]["tasks"][0]["id"]);
    for key in [&duplicate["key"], &chat["key"]] {
        assert!(s.call(json!({"op":"task_batch","keys":[key]})).is_err());
    }
    let task = second["w"]["tasks"][0]["id"].clone();
    s.call(json!({"op":"task","action":"link","id":task,"origin":"r1","suggestion":chat["suggestion"]}))?;
    s.call(json!({"op":"task","action":"update","id":task,"title":"名前を変更した作業"}))?;
    s.call(json!({"op":"edit_note","id":"n3","text":"# 修正版\nすべて完了しました。"}))?;
    let revised = state(&s);
    assert!(revised["candidates"]
        .as_array()
        .unwrap()
        .iter()
        .all(|c| c["origin"] != "r1" && c["meeting"] != true));
    assert!(s
        .call(json!({"op":"task_batch","keys":[note["key"]]}))
        .is_err());
    let toggle = json!({"op":"task","action":"done","id":task,"expected_done":false,"done":true});
    s.call(toggle.clone())?;
    assert!(s.call(toggle).is_err());
    s.call(json!({"op":"task","action":"done","id":task,"expected_done":true,"done":false}))?;
    Ok(())
}

#[test]
fn signin_retry_is_limited_to_manual_mode_and_never_reads_messages() -> Result<()> {
    for mode in [Mode::Check, Mode::Desktop] {
        let h = Arc::new(Ui::default());
        let dir = tempfile::tempdir()?;
        let s = Service::new(Store::ephemeral()?, dir.path().into(), h.clone(), mode)?;
        let restart = json!({"op":"teams","visible":true,"restart":true});
        assert!(s.call(restart.clone()).is_err());
        s.call(json!({"op":"teams","visible":true}))?;
        s.call(restart.clone())?;
        assert!(s
            .call(json!({"op":"teams","id":"other","visible":true,"restart":true}))
            .is_err());
        s.call(json!({"op":"teams","visible":false}))?;
        assert!(s.call(restart).is_err());
        assert_eq!(h.calls.lock().unwrap().as_slice(), ["retry"]);
    }
    Ok(())
}

#[test]
fn check_mode_never_registers_syncs_edits_posts_or_loads_a_demo() -> Result<()> {
    let h = Arc::new(Ui::default());
    let dir = tempfile::tempdir()?;
    let s = Service::new(
        Store::ephemeral()?,
        dir.path().into(),
        h.clone(),
        Mode::Check,
    )?;
    let before = state(&s);
    assert_eq!(before["check"], true);
    s.call(json!({"op":"teams","visible":true}))?;
    assert_eq!(state(&s)["manual"], true);
    for op in [
        "register",
        "sync",
        "inspect",
        "config",
        "probe",
        "analyze",
        "task",
        "task_batch",
        "task_prefill",
        "begin_import",
        "demo",
        "toggle_pause",
        "prepare",
        "confirm",
        "resolve",
        "review",
    ] {
        assert!(
            s.call(json!({"op":op,"enabled":true,"approved":true}))
                .is_err(),
            "{op}"
        );
    }
    assert!(s
        .call(json!({"op":"teams","visible":true,"id":"x"}))
        .is_err());
    s.call(json!({"op":"teams","visible":false}))?;
    s.tick()?;
    assert_eq!(state(&s)["w"], before["w"]);
    assert!(h.calls.lock().unwrap().is_empty());
    Ok(())
}

#[test]
fn tray_counts_only_actionable_deadlines_and_demo_is_private() -> Result<()> {
    let (_dir, s, _h) = service();
    let today = local(now()).date_naive();
    for (title, due) in [
        ("期限なし", String::new()),
        ("昨日", today.pred_opt().unwrap().to_string()),
        ("明日", today.succ_opt().unwrap().to_string()),
        ("今日", format!("{today}T23:00")),
    ] {
        s.call(json!({"op":"task","action":"create","title":title,"due":due}))?;
    }
    assert_eq!(s.activity().unwrap().due, 2);
    assert_eq!(s.activity().unwrap().follow_up, 0);
    let task = state(&s)["w"]["tasks"][0]["id"].clone();
    s.call(json!({"op":"task","action":"done","id":task,"done":true}))?;
    assert_eq!(s.activity().unwrap().due, 1);
    s.call(json!({"op":"demo","enabled":true}))?;
    assert_eq!(s.activity().unwrap().due, 0);
    s.call(json!({"op":"demo","enabled":false}))?;
    assert_eq!(s.activity().unwrap().due, 1);
    Ok(())
}

#[test]
fn desktop_never_polls_by_activating_chats_even_with_old_auto_settings() -> Result<()> {
    let h = Arc::new(Ui::default());
    let dir = tempfile::tempdir()?;
    let s = Service::new(
        Store::ephemeral()?,
        dir.path().into(),
        h.clone(),
        Mode::Desktop,
    )?;
    register(&s, &h)?;
    s.call(json!({"op":"dock","enabled":true}))?;
    h.calls.lock().unwrap().clear();
    s.tick()?;
    // Even if Teams cannot supply a badge snapshot, there is no fallback
    // to opening an unread chat or emulating a user gesture.
    assert_eq!(h.calls.lock().unwrap().as_slice(), ["observe"]);
    assert!(state(&s)["monitor"]["error"].is_string());
    s.call(json!({"op":"demo","enabled":true}))?;
    assert_eq!(state(&s)["docked"], true);
    s.tick()?;
    assert_eq!(h.count("observe"), 1);
    s.call(json!({"op":"demo","enabled":false}))?;
    assert_eq!(state(&s)["docked"], true);
    s.call(json!({"op":"dock","enabled":false}))?;
    s.tick()?;
    assert_eq!(h.calls.lock().unwrap().as_slice(), ["observe", "observe"]);
    Ok(())
}

#[test]
fn meeting_list_reads_metadata_without_summarizing_or_opening_teams() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let dir = tmp.path().join("input");
    fs::create_dir_all(&dir)?;
    for f in [
        "2025-05-14_0930_開発定例.vtt",
        "2025-05-21_0930_開発定例.docx",
        "2099-05-14_0930_未来.vtt",
        "ignore.txt",
        "~temp.docx",
    ] {
        fs::write(dir.join(f), "not a transcript")?;
    }
    let mut w = Workspace::default();
    w.config.watch_dir = dir.to_string_lossy().into_owned();
    let mut store = Store::ephemeral()?;
    store.save(&w, None)?;
    let ui = Arc::new(Ui::default());
    let s = Service::new(store, tmp.path().into(), ui.clone(), Mode::Desktop)?;
    let files = s.call(json!({"op":"meeting_files"}))?;
    assert_eq!(files.as_array().unwrap().len(), 2);
    assert_eq!(files[0]["started"], "2025-05-21T09:30");
    assert_eq!(files[1]["title"], "開発定例");
    assert_ne!(files[0]["id"], files[1]["id"]);
    assert!(!files.to_string().contains("not a transcript"));
    assert!(s
        .call(json!({"op":"summarize","kind":"file","id":files[0]["id"]}))
        .is_err());
    assert_eq!(state(&s)["w"]["notes"], json!([]));
    assert!(ui.calls.lock().unwrap().is_empty());
    Ok(())
}
