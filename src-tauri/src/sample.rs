//! Data from the approved, fictional design. No Teams session or AI connection.
use crate::{minutes, model::*};
use anyhow::Result;
pub const DATE: &str = "2026-12-16T15:20:00+09:00";
pub fn seed() -> Result<Workspace> {
    let mut w: Workspace = serde_json::from_str(include_str!("sample.json"))?;
    let t = now();
    w.last_sync = chrono::DateTime::parse_from_rfc3339(DATE)?.timestamp() - 150;
    for source in &mut w.sources {
        source.last_success = w.last_sync;
        source.range_start = source
            .messages
            .first()
            .map(|m| m.time.clone())
            .unwrap_or_default();
        source.range_end = source
            .messages
            .last()
            .map(|m| m.time.clone())
            .unwrap_or_default();
        source.count = source.messages.len();
        source.changes = source
            .messages
            .last()
            .map(|m| vec![m.id.clone()])
            .unwrap_or_default();
        for message in &mut source.messages {
            message.seen = t;
            if !message.mine && source.changes.contains(&message.id) {
                message.review = uid();
                message.changed = w.last_sync;
            }
        }
    }
    for item in &mut w.items {
        let s = w.sources.iter().find(|s| s.id == item.source).unwrap();
        let m = s.messages.iter().find(|m| m.id == item.message).unwrap();
        item.fingerprint = m.signature();
        item.created = t
            - (chrono::DateTime::parse_from_rfc3339(DATE)?
                - chrono::DateTime::parse_from_rfc3339(&m.time)?)
            .num_seconds();
        item.updated = item.created;
    }
    for task in &mut w.tasks {
        task.created = t;
        task.updated = t;
    }
    for note in &mut w.notes {
        note.created = t;
        note.markdown = minutes::render(note, include_str!("../../config/templates/meeting.md"))?
            .replace("ローカル抽出の下書き（発言・担当を要確認）", "サンプル");
        note.content_id = digest(&note.cues);
    }
    w.log(
        "サンプルを開始",
        "架空のデータを使用中。実際の送信は行いません。",
        "",
    );
    Ok(w)
}
