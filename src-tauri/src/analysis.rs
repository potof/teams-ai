//! Generate review candidates. No method in this module can mutate Teams.
use crate::{
    ai::{Model, Policy, Rules},
    model::*,
};
use anyhow::{ensure, Context, Result};
use chrono::{Datelike, Duration, NaiveDate};
use regex::Regex;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::HashSet, sync::LazyLock};

static DATE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?:(\d{4})[年/-])?(\d{1,2})[月/-](\d{1,2})日?").unwrap());
static TIME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(午前|午後)?(\d{1,2})(?:時|:|：)(?:(\d{1,2})分?)?").unwrap());
static DOW: LazyLock<Regex> =
    LazyLock::new(|| Regex::new("(今週|来週)?([月火水木金土日])曜").unwrap());

pub fn due(text: &str, base: NaiveDate) -> String {
    let day = if let Some(c) = DATE.captures(text) {
        let Some(month) = c[2].parse::<u32>().ok() else {
            return String::new();
        };
        let year = c
            .get(1)
            .and_then(|m| m.as_str().parse().ok())
            .unwrap_or(base.year() + i32::from(month == 1 && base.month() == 12));
        c[3].parse()
            .ok()
            .and_then(|d| NaiveDate::from_ymd_opt(year, month, d))
    } else if text.contains("明後日") {
        base.checked_add_signed(Duration::days(2))
    } else if text.contains("明日") {
        base.checked_add_signed(Duration::days(1))
    } else if text.contains("本日") || text.contains("今日") {
        Some(base)
    } else if let Some(c) = DOW.captures(text) {
        let dow = "月火水木金土日"
            .chars()
            .position(|ch| c[2].starts_with(ch))
            .unwrap() as i64;
        let d = dow - i64::from(base.weekday().num_days_from_monday());
        base.checked_add_signed(Duration::days(match c.get(1).map(|m| m.as_str()) {
            Some("来週") => d + 7,
            Some("今週") => d,
            _ => d.rem_euclid(7),
        }))
    } else {
        None
    };
    let Some(day) = day else { return String::new() };
    if let Some(c) = TIME.captures(text) {
        let mut hour = c[2].parse::<u32>().unwrap_or(24);
        match c.get(1).map(|m| m.as_str()) {
            Some("午後") if hour < 12 => hour += 12,
            Some("午前") if hour == 12 => hour = 0,
            _ => {}
        }
        let minute = c.get(3).and_then(|m| m.as_str().parse().ok()).unwrap_or(0);
        if let Some(dt) = day.and_hms_opt(hour, minute, 0) {
            return dt.format("%Y-%m-%dT%H:%M").to_string();
        }
    }
    day.to_string()
}

pub(crate) fn message_due(m: &Message) -> String {
    chrono::DateTime::parse_from_rfc3339(&m.time)
        .map(|d| local(d.timestamp()).date_naive())
        .ok()
        .or_else(|| NaiveDate::parse_from_str(m.time.get(..10).unwrap_or(""), "%Y-%m-%d").ok())
        .map(|day| due(&m.text, day))
        .unwrap_or_default()
}

fn contains(text: &str, words: &[String]) -> bool {
    words
        .iter()
        .any(|w| !w.trim().is_empty() && text.contains(w))
}
fn urgent(r: &Rules, m: &Message) -> bool {
    contains(&m.text, &r.priority_words)
        || r.priority_people
            .iter()
            .any(|n| normalized(n) == normalized(&m.author))
}
pub(crate) fn task_text(body: &str) -> String {
    let body = body.split_once("さん、").map(|x| x.1).unwrap_or(body);
    let body = body.trim_end_matches(['？', '。', '?', '！', '!']);
    let mut result = body.to_owned();
    for (suffix, ending) in [
        ("していただけますか", "する"),
        ("をお願いできますか", "を行う"),
        ("をお願いします", "を行う"),
        ("お願いします", "する"),
        ("してください", "する"),
        ("してもらえますか", "する"),
        ("してほしい", "する"),
        ("して", "する"),
    ] {
        if let Some(stem) = body.strip_suffix(suffix) {
            result = format!("{stem}{ending}");
            break;
        }
    }
    clean(&result, 100)
}

fn new_item(s: &Source, m: &Message, kind: &str) -> Item {
    let t = now();
    Item {
        id: uid(),
        source: s.id.clone(),
        message: m.id.clone(),
        fingerprint: m.signature(),
        author: m.author.clone(),
        kind: kind.into(),
        status: "open".into(),
        created: t,
        updated: t,
        ..Item::default()
    }
}

fn local_item(source: &Source, idx: usize, cfg: &Config, rules: &Rules) -> Option<Item> {
    let m = &source.messages[idx];
    let text = &m.text;
    static REQUEST_END: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(して|してほしい|もらえますか|いただきたい|願います|お願いしたい|お願い)[。！!？?\s]*$").unwrap()
    });
    let like_requested = [
        "いいねで",
        "いいねを",
        "いいねお願い",
        "リアクションで",
        "👍で",
    ]
    .iter()
    .any(|s| text.contains(s));
    let asking = contains(text, &rules.request_words)
        || text.contains(['?', '？'])
        || REQUEST_END.is_match(text)
        || like_requested;
    let promise = contains(text, &rules.promise_words);
    let me = cfg.names().iter().any(|w| normalized(text).contains(w));
    let same_thread = |v: &Message| v.thread == m.thread;
    let later = &source.messages[idx + 1..];
    // A later message in an unrelated discussion is not evidence that
    // the request has been handled. Only collapse an adjacent hand-off.
    let next = later.iter().find(|v| same_thread(v));
    let answered = next.is_some_and(|v| {
        v.mine != m.mine
            && (!v.thread.is_empty()
                || (v.mine && contains(&v.text, &rules.promise_words))
                || [
                    "対応しました",
                    "承知しました",
                    "回答します",
                    "確認しました",
                    "お送りしました",
                ]
                .iter()
                .any(|s| v.text.contains(s)))
    });
    let kind = if m.mine && promise && !text.contains(['?', '？']) {
        "promise"
    } else if m.mine && asking && !answered {
        "waiting"
    } else if !m.mine && (asking || me) && !answered && !text.contains("返信不要") {
        if !me && (source.identity.channel || text.contains("誰か") || text.contains("さん、"))
        {
            "check"
        } else {
            "reply"
        }
    } else {
        return None;
    };
    let mut item = new_item(source, m, kind);
    let prev = source.messages[..idx]
        .iter()
        .rev()
        .find(|v| !v.mine && same_thread(v));
    let context = if kind == "promise" && text.chars().count() <= 24 {
        prev.map(|a| a.text.as_str()).unwrap_or(text)
    } else {
        text
    };
    item.title = clean(context, 42);
    item.summary = clean(context, 200);
    item.tag = match kind {
        "promise" => "自分の約束",
        "waiting" => "回答待ち",
        "check" => "担当未確認",
        _ if text.contains("前倒し") || text.contains("変更") => "変更の相談",
        _ if text.contains("お願い") => "依頼",
        _ => "質問",
    }
    .into();
    item.urgent = urgent(rules, m);
    item.draft = match kind {
        "waiting" => "先日お願いした件について、その後の状況を教えていただけますか？",
        "reply" => "ご連絡ありがとうございます。内容を確認して、改めてお返事します。",
        _ => "",
    }
    .into();
    item.like_suggested = !m.mine && like_requested;
    if item.like_suggested {
        item.tag = "いいね候補".into();
        item.draft.clear();
    }
    let mut deadline = message_due(m);
    if text.contains("前倒し") || (asking && text.contains("変更")) {
        deadline.clear();
    }
    if kind == "waiting" {
        item.follow_up = deadline;
    } else if !item.like_suggested {
        item.suggestions.push(Suggestion {
            title: task_text(context),
            owner: if kind == "check" {
                "未定".into()
            } else {
                cfg.user.clone()
            },
            due: deadline,
            evidence: m.id.clone(),
        });
    }
    item.via = "local".into();
    Some(item)
}

pub fn local_items(
    source: &Source,
    cfg: &Config,
    rules: &Rules,
    ids: &HashSet<String>,
) -> Vec<Item> {
    source
        .messages
        .iter()
        .enumerate()
        .filter(|(_, m)| ids.contains(&m.id))
        .filter_map(|(n, _)| local_item(source, n, cfg, rules))
        .collect()
}

const FORMAT: &str = r#"次の形式で出力する。items は対象番号(focus)のうち対応が必要な発言だけ。不要なら空配列。
{"items":[{"index":0,"kind":"reply","title":"短い件名","summary":"要点と根拠","tag":"依頼","urgent":false,"like":false,"draft":"返信案","tasks":[{"title":"具体的な作業","owner":"氏名または未定","due":"YYYY-MM-DDTHH:MM または YYYY-MM-DD または空文字"}]}]}
受領確認にいいねが適切な場合にだけ like を true にする。like は人への提案であり、実行や承認ではない。
kind は他者から本人への質問や依頼なら reply、本人の約束なら promise、本人が依頼し返事を待っているなら waiting、担当不明なら check。期限がないときや変更の相談には空文字。時間帯は日本時間。日付の基準は元の発言日時。既存タスクの変更や送信はできない。
背景が不足し過去の発言の検索が必要な場合だけ、最初の応答として {"search":"短い検索語"} を返してもよい。"#;

#[derive(Deserialize, Default)]
#[serde(default)]
struct Finding {
    index: Option<usize>,
    kind: String,
    title: String,
    summary: String,
    draft: String,
    tag: String,
    urgent: bool,
    like: bool,
    tasks: Vec<Suggestion>,
}
fn input(n: usize, m: &Message) -> Value {
    json!({"index":n,"mine":m.mine,"author":m.author,"time":m.time,"text":clean(&m.text,3200)})
}

/// One extra, bounded, literal search over the same already-authorized thread.
/// Model output cannot select another conversation, URL, command, or filename.
pub fn model_items(
    source: &Source,
    cfg: &Config,
    p: &Policy,
    ids: &HashSet<String>,
    model: &dyn Model,
) -> Result<Vec<Item>> {
    let focus: Vec<usize> = source
        .messages
        .iter()
        .enumerate()
        .filter(|(_, m)| ids.contains(&m.id))
        .map(|x| x.0)
        .collect();
    let mut out = vec![];
    let instructions = format!("{}\n{}", p.conversation, FORMAT);
    for batch in focus.chunks(p.rules.analysis_batch) {
        let mut context: Vec<Value> = vec![];
        for &n in batch {
            for (k, message) in source
                .messages
                .iter()
                .enumerate()
                .take(n + 4)
                .skip(n.saturating_sub(2))
            {
                if !context.iter().any(|x| x["index"] == k) {
                    context.push(input(k, message))
                }
            }
        }
        let mut data = json!({"me":cfg.user,"aliases":cfg.aliases,"conversation":source.identity.title,
                            "today":local(now()).date_naive(),"focus":batch,"messages":context});
        let mut answer = model.complete(&instructions, &data)?;
        if let Some(q) = answer
            .get("search")
            .and_then(Value::as_str)
            .map(|x| clean(x, 64))
            .filter(|q| !q.is_empty())
        {
            let hits = source
                .messages
                .iter()
                .enumerate()
                .rev()
                .filter(|(_, m)| m.text.contains(&q))
                .take(5)
                .map(|(n, m)| input(n, m))
                .collect::<Vec<_>>();
            data["matches"] = json!(hits);
            answer = model.complete(
                &format!("{instructions}\n検索済みです。items を必ず返してください。"),
                &data,
            )?;
        }
        let items = answer["items"]
            .as_array()
            .context("AI から会話解析の結果が得られませんでした。")?;
        let mut used = HashSet::new();
        for proposed in items {
            let r: Finding =
                serde_json::from_value(proposed.clone()).context("会話解析の項目が不正です。")?;
            let n = r.index.context("AI の根拠がありません。")?;
            ensure!(batch.contains(&n), "AI の引用先が対象外です。");
            if !used.insert(n) {
                continue;
            }
            let m = &source.messages[n];
            let valid = if m.mine {
                matches!(r.kind.as_str(), "promise" | "waiting")
            } else {
                matches!(r.kind.as_str(), "reply" | "check")
            };
            let kind = if valid { r.kind.as_str() } else { "check" };
            let mut item = new_item(source, m, kind);
            item.via = "ai".into();
            item.title = clean(&r.title, 92);
            if item.title.is_empty() {
                item.title = clean(&m.text, 45);
            }
            item.summary = clean(&r.summary, 900);
            if valid {
                item.draft = clean(&r.draft, 3000);
            }
            item.urgent = r.urgent || urgent(&p.rules, m);
            item.like_suggested = valid && r.like && !m.mine;
            item.tag = if valid {
                clean(&r.tag, 14)
            } else {
                "担当未確認".into()
            };
            for task in r
                .tasks
                .into_iter()
                .filter(|s| !s.title.trim().is_empty())
                .take(8)
            {
                if kind == "waiting" {
                    if item.follow_up.is_empty() && date_ok(&task.due) {
                        item.follow_up = task.due;
                    }
                    continue;
                }
                item.suggestions.push(Suggestion {
                    title: clean(&task.title, 155),
                    owner: clean(&task.owner, 70),
                    due: if date_ok(&task.due) {
                        task.due
                    } else {
                        String::new()
                    },
                    evidence: m.id.clone(),
                })
            }
            out.push(item);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn casual_requests_not_lost_when_another_topic_follows() {
        let dir = tempfile::tempdir().unwrap();
        let rules = Policy::load(dir.path()).unwrap().rules;
        let cfg = Config {
            user: "鈴木".into(),
            ..Default::default()
        };
        let s = Source {
            messages: vec![
                Message {
                    id: "1".into(),
                    time: "2026-12-15T21:45:00Z".into(),
                    text: "金曜までに見積もりを更新して".into(),
                    ..Default::default()
                },
                Message {
                    id: "2".into(),
                    text: "別件ですが企画書が届きました。".into(),
                    mine: true,
                    ..Default::default()
                },
                Message {
                    id: "3".into(),
                    text: "確認後、いいねで教えてください。".into(),
                    ..Default::default()
                },
                Message {
                    id: "4".into(),
                    text: "明日の14時に確認できますか？".into(),
                    time: "2026-12-16T23:30:00Z".into(),
                    mine: true,
                    ..Default::default()
                },
            ],
            ..Default::default()
        };
        let list = local_items(
            &s,
            &cfg,
            &rules,
            &s.messages.iter().map(|m| m.id.clone()).collect(),
        );
        assert_eq!(list.len(), 3);
        assert_eq!(list[0].suggestions[0].due, "2026-12-18");
        assert!(list[0].suggestions[0].title.ends_with("更新する"));
        assert!(list[1].like_suggested);
        assert!(list[1].suggestions.is_empty());
        assert_eq!(list[2].follow_up, "2026-12-18T14:00");
    }
    #[test]
    fn dates() {
        let d = NaiveDate::from_ymd_opt(2026, 12, 16).unwrap();
        assert_eq!(due("金曜までに", d), "2026-12-18");
        assert_eq!(due("明日の午後3時30分", d), "2026-12-17T15:30");
        assert_eq!(due("来週の話", d), "");
        assert_eq!(due("1月10日まで", d), "2027-01-10");
    }
    #[test]
    fn separates_promises_from_replies() {
        let dir = tempfile::tempdir().unwrap();
        let p = Policy::load(dir.path()).unwrap();
        let cfg = Config {
            user: "鈴木".into(),
            ..Default::default()
        };
        let s = Source {
            messages: vec![
                Message {
                    id: "1".into(),
                    text: "鈴木さん、資料の更新をお願いできますか？".into(),
                    ..Default::default()
                },
                Message {
                    id: "2".into(),
                    text: "確認します".into(),
                    mine: true,
                    ..Default::default()
                },
                Message {
                    id: "3".into(),
                    text: "明日の15時に前倒しできますか？".into(),
                    ..Default::default()
                },
            ],
            ..Default::default()
        };
        let items = local_items(
            &s,
            &cfg,
            &p.rules,
            &s.messages.iter().map(|m| m.id.clone()).collect(),
        );
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].kind, "promise");
        assert_eq!(items[1].kind, "reply");
        assert!(items[1].suggestions[0].due.is_empty());
    }
}
