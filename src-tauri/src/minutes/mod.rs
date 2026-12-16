//! Teams transcript ingestion, bounded local/AI extraction, and lossless file publishing.
mod parse;
pub use parse::{parse, MAX_FILE};

use crate::{
    ai::{Model, Policy},
    analysis::due,
    model::*,
};
use anyhow::{bail, ensure, Context, Result};
use chrono::NaiveDateTime;
use regex::Regex;
use serde::Deserialize;
use serde_json::json;
use std::{
    collections::{BTreeSet, HashSet},
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::LazyLock,
};

#[derive(Clone, Debug)]
pub struct Input {
    pub title: String,
    pub started: String,
    pub source: String,
    pub cues: Vec<Cue>,
    pub content_id: String,
}
impl Input {
    pub fn new(title: &str, started: &str, source: &str, ext: &str, bytes: &[u8]) -> Result<Self> {
        let title = clean(title, 160);
        ensure!(!title.is_empty(), "会議名が必要です。");
        ensure!(
            started.is_empty() || (started.len() == 16 && date_ok(started)),
            "開催日時を確認してください。"
        );
        let cues = parse(ext, bytes)?;
        let content_id = digest(&(&title, started, &cues));
        Ok(Self {
            title,
            started: started.into(),
            source: source.into(),
            cues,
            content_id,
        })
    }
    pub fn hint(filename: &str) -> (String, String) {
        static FORMAT: LazyLock<Regex> = LazyLock::new(|| {
            Regex::new(r"(20\d\d)[-_.年]?(\d\d)[-_.月]?(\d\d)日?[ _T-]+(\d\d)[.:時_-]?(\d\d)(?:[.:_-]?\d\d)?").unwrap()
        });
        let stem = Path::new(filename)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("");
        if let Some(c) = FORMAT.captures(stem) {
            let dt = format!("{}-{}-{}T{}:{}", &c[1], &c[2], &c[3], &c[4], &c[5]);
            if date_ok(&dt) {
                let s = FORMAT.replace(stem, "");
                return (s.trim_matches(['-', '_', ' ']).to_string(), dt);
            }
        }
        (stem.into(), String::new())
    }
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Fact {
    index: Option<usize>,
    text: String,
    owner: String,
    due: String,
}
#[derive(Default, Deserialize)]
#[serde(default)]
struct ModelNote {
    summary: String,
    decisions: Vec<Fact>,
    actions: Vec<Fact>,
    open: Vec<Fact>,
}

const FORMAT: &str = r#"JSON の形式は {"summary":"要点","decisions":[{"index":1,"text":"決定内容"}],"actions":[{"index":2,"text":"作業","owner":"話者の氏名または未定","due":"YYYY-MM-DDTHH:MM または YYYY-MM-DD または空文字"}],"open":[{"index":3,"text":"未決事項"}]}。
index は引用した発言の index をそのまま返す。開催日時が不明なら相対期限を日付に変換しない。該当なしは空配列。決定していない提案を決定事項に含めない。"#;

#[derive(Default)]
struct Findings {
    summary: Vec<String>,
    actions: Vec<Suggestion>,
    decisions: Vec<Point>,
    open: Vec<Point>,
    refs: BTreeSet<usize>,
}
fn cite(c: &Cue) -> String {
    format!(
        "{}　{}",
        c.time,
        if c.speaker.is_empty() {
            "話者不明"
        } else {
            &c.speaker
        }
    )
}

impl Findings {
    fn add(&mut self, kind: &str, cue: &Cue, n: usize, value: &str, owner: &str, date: &str) {
        let text = clean(value, 350);
        if text.is_empty() {
            return;
        }
        self.refs.insert(n);
        let evidence = cite(cue);
        if kind == "actions" {
            let s = Suggestion {
                title: text,
                owner: if owner.trim().is_empty() {
                    "未定".into()
                } else {
                    clean(owner, 80)
                },
                due: if date_ok(date) {
                    date.into()
                } else {
                    String::new()
                },
                evidence,
            };
            if !self.actions.contains(&s) {
                self.actions.push(s)
            }
        } else {
            let p = Point { text, evidence };
            let dst = if kind == "decisions" {
                &mut self.decisions
            } else {
                &mut self.open
            };
            if !dst.contains(&p) {
                dst.push(p)
            }
        }
    }
}

fn local_extract(input: &Input) -> Findings {
    let mut facts = Findings::default();
    let day = NaiveDateTime::parse_from_str(&input.started, "%Y-%m-%dT%H:%M")
        .ok()
        .map(|d| d.date());
    for (n, c) in input.cues.iter().enumerate() {
        let t = &c.text;
        let has = |a: &[&str]| a.iter().any(|w| t.contains(w));
        if has(&[
            "未決",
            "未定",
            "保留",
            "持ち越",
            "決まってい",
            "相談が必要",
            "要確認",
            "課題です",
            "検討中",
        ]) {
            facts.add("open", c, n, t, "", "");
        } else if has(&[
            "担当します",
            "作成します",
            "用意します",
            "共有します",
            "私が",
            "確認します",
            "対応します",
            "連絡します",
            "提出します",
            "更新します",
            "送ります",
            "やります",
            "引き取ります",
        ]) && !has(&["ですか", "ますか", "？", "?", "しません"])
        {
            let d = day.map(|b| due(t, b)).unwrap_or_default();
            facts.add("actions", c, n, t, &c.speaker, &d);
        } else if has(&[
            "決定",
            "確定",
            "合意",
            "採用します",
            "承認します",
            "とします",
            "にしましょう",
            "判断しましょう",
            "進めましょう",
        ]) && !has(&["検討", "提案", "ですか", "？", "?", "しません"])
        {
            facts.add("decisions", c, n, t, "", "");
        }
    }
    let mut summary = facts
        .decisions
        .iter()
        .map(|p| p.text.clone())
        .chain(facts.actions.iter().map(|s| s.title.clone()))
        .chain(facts.open.iter().map(|p| p.text.clone()))
        .take(4)
        .collect::<Vec<_>>();
    if summary.is_empty() {
        summary = input
            .cues
            .iter()
            .take(3)
            .map(|c| clean(&c.text, 140))
            .collect();
        facts.refs.extend(0..summary.len());
    }
    facts
        .summary
        .push(format!("発言抜粋　{}", summary.join(" ")));
    facts
}
fn model_extract(
    input: &Input,
    model: &dyn Model,
    policy: &Policy,
    cfg: &Config,
) -> Result<Findings> {
    let mut facts = Findings::default();
    let mut chunks = vec![];
    let mut from = 0;
    let mut size = 0;
    for (idx, cue) in input.cues.iter().enumerate() {
        let cost = cue.text.chars().count() + cue.speaker.chars().count() + 60;
        if size > 0 && size + cost > policy.rules.minutes_chunk {
            chunks.push(from..idx);
            from = idx;
            size = 0;
        }
        size += cost;
    }
    chunks.push(from..input.cues.len());
    ensure!(
        chunks.len() <= 48,
        "文字起こしが長すぎます。分割するか、設定の解析サイズを調整してください。"
    );
    for range in chunks {
        let entries = range
            .clone()
            .map(|idx| json!({"index":idx,"cue":input.cues[idx]}))
            .collect::<Vec<_>>();
        let payload =
            json!({"me":cfg.user,"title":input.title,"started":input.started,"transcript":entries});
        let res = model.complete(&format!("{}\n{}", policy.meeting, FORMAT), &payload)?;
        let result: ModelNote =
            serde_json::from_value(res).context("AI の会議解析形式を確認してください。")?;
        ensure!(!result.summary.trim().is_empty(), "議事録の要点が空です。");
        facts.summary.push(clean(&result.summary, 1100));
        for (kind, group) in [
            ("decisions", result.decisions),
            ("actions", result.actions),
            ("open", result.open),
        ] {
            for f in group.into_iter().take(40) {
                let i = f.index.context("発言の根拠番号がありません。")?;
                ensure!(range.contains(&i), "AI が対象外の発言を参照しました。");
                facts.add(kind, &input.cues[i], i, &f.text, &f.owner, &f.due);
            }
        }
    }
    Ok(facts)
}

pub fn generate(
    input: Input,
    revision: u32,
    policy: &Policy,
    cfg: &Config,
    model: Option<&dyn Model>,
) -> Result<Note> {
    let facts = match model {
        Some(ai) => model_extract(&input, ai, policy, cfg)?,
        None => local_extract(&input),
    };
    let excerpts = if cfg.save_transcript {
        input.cues
    } else {
        facts.refs.iter().map(|&i| input.cues[i].clone()).collect()
    };
    let mut note = Note {
        id: uid(),
        title: input.title,
        started: input.started,
        source: input.source,
        summary: facts.summary.join("\n"),
        decisions: facts.decisions,
        actions: facts.actions,
        open: facts.open,
        cues: excerpts,
        via: if model.is_some() { "ai" } else { "local" }.into(),
        created: now(),
        full_transcript: cfg.save_transcript,
        revision,
        content_id: input.content_id,
        ..Default::default()
    };
    note.markdown = render(&note, &policy.template)?;
    Ok(note)
}

fn md(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('[', "&#91;")
        .replace(']', "&#93;")
        .replace('|', "&#124;")
        .replace(['\r', '\n'], " ")
}
fn list(lines: impl Iterator<Item = String>) -> String {
    let joined = lines.collect::<Vec<_>>().join("\n");
    if joined.is_empty() {
        "該当なし".into()
    } else {
        joined
    }
}
pub fn render(note: &Note, template: &str) -> Result<String> {
    static FIELD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\{\{([a-z_]+)\}\}").unwrap());
    let points = |set: &[Point]| {
        list(
            set.iter()
                .map(|p| format!("- {}（{}）", md(&p.text), md(&p.evidence))),
        )
    };
    let mut unknown = HashSet::new();
    let text = FIELD.replace_all(template, |m: &regex::Captures<'_>| match &m[1] {
        "title" => md(&note.title),
        "status" => format!(
            "{}・第{}版・未共有",
            if note.via == "ai" {
                "AI 下書き"
            } else {
                "ローカル抽出の下書き（発言・担当を要確認）"
            },
            note.revision
        ),
        "started" => {
            if note.started.is_empty() {
                "日時未確認".to_string()
            } else {
                note.started.replace('T', " ")
            }
        }
        "source" => {
            if note.source.is_empty() {
                "文字起こしファイル".to_string()
            } else {
                "Teams 会議の文字起こし".to_string()
            }
        }
        "summary" => note
            .summary
            .lines()
            .map(md)
            .collect::<Vec<_>>()
            .join("\n\n"),
        "decisions" => points(&note.decisions),
        "open" => points(&note.open),
        "actions" => list(note.actions.iter().map(|a| {
            format!(
                "- [ ] {}（担当 {}、期限 {}、{}）",
                md(&a.title),
                md(&a.owner),
                if a.due.is_empty() {
                    "未定".into()
                } else {
                    a.due.replace('T', " ")
                },
                md(&a.evidence)
            )
        })),
        "quotes" => list(
            note.cues
                .iter()
                .filter(|c| {
                    note.actions.iter().any(|a| a.evidence == cite(c))
                        || note
                            .decisions
                            .iter()
                            .chain(note.open.iter())
                            .any(|p| p.evidence == cite(c))
                })
                .take(60)
                .map(|c| format!("- **{}**　{}", md(&cite(c)), md(&clean(&c.text, 500)))),
        ),
        other => {
            unknown.insert(other.to_owned());
            String::new()
        }
    });
    ensure!(
        unknown.is_empty() && !text.trim().is_empty() && text.len() <= 4_000_000,
        "議事録テンプレートのプレースホルダーとサイズを確認してください。"
    );
    Ok(text.trim_end().to_owned() + "\n")
}

pub fn filename(n: &Note) -> String {
    let title = n
        .title
        .chars()
        .map(|c| {
            if c.is_control() || r#"<>:"/\|?*"#.contains(c) {
                '_'
            } else {
                c
            }
        })
        .take(55)
        .collect::<String>();
    let prefix = NaiveDateTime::parse_from_str(&n.started, "%Y-%m-%dT%H:%M")
        .map(|dt| dt.format("%Y-%m-%d_%H%M").to_string())
        .unwrap_or_else(|_| format!("{}-日時未確認", local(n.created).format("%Y-%m-%d_%H%M")));
    let rev = if n.revision > 1 {
        format!("_v{}", n.revision)
    } else {
        String::new()
    };
    format!("{prefix}_{}{rev}.md", title.trim_matches([' ', '.']))
}

/// Write into a temporary file in the destination directory, then make it visible
/// without replacing any existing note, including one edited outside this app.
pub fn publish(n: &Note, root: &Path) -> Result<PathBuf> {
    let date = NaiveDateTime::parse_from_str(&n.started, "%Y-%m-%dT%H:%M")
        .unwrap_or_else(|_| local(n.created).naive_local());
    let dir = root
        .join(date.format("%Y").to_string())
        .join(date.format("%m").to_string());
    fs::create_dir_all(&dir).context("議事録フォルダーを作成できません。")?;
    let base = filename(n);
    let mut tmp =
        tempfile::NamedTempFile::new_in(&dir).context("議事録フォルダーに書き込めません。")?;
    tmp.write_all(n.markdown.as_bytes())?;
    tmp.as_file().sync_all()?;
    for i in 0..=500 {
        let path = if i == 0 {
            dir.join(&base)
        } else {
            dir.join(format!("{}_{}.md", base.trim_end_matches(".md"), i + 1))
        };
        match tmp.persist_noclobber(&path) {
            Ok(_) => return Ok(path),
            Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => tmp = e.file,
            Err(_) => bail!("議事録を保存できません。保存先の権限と空き容量を確認してください。"),
        }
    }
    bail!("同名のファイルが多すぎます。")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn generates_files_and_preserves_user_edits() {
        let dir = tempfile::tempdir().unwrap();
        let policy = Policy::load(dir.path()).unwrap();
        let input = Input::new(
            "../計画: |/資料",
            "2026-12-16T09:30",
            "",
            "vtt",
            "WEBVTT\n\n00:01:23.000 --> 00:01:25.000\n<v 鈴木>明日の17時までに共有します。</v>"
                .as_bytes(),
        )
        .unwrap();
        let note = generate(input, 1, &policy, &Config::default(), None).unwrap();
        assert_eq!(note.actions[0].due, "2026-12-17T17:00");
        assert!(note.markdown.contains("00:01:23"));
        let first = publish(&note, dir.path()).unwrap();
        assert_eq!(first.parent().unwrap(), dir.path().join("2026/12"));
        fs::write(&first, "手動編集").unwrap();
        let second = publish(&note, dir.path()).unwrap();
        assert_ne!(first, second);
        assert_eq!(fs::read_to_string(first).unwrap(), "手動編集");
        assert_eq!(fs::read_to_string(second).unwrap(), note.markdown);
        assert_eq!(
            Input::hint("2026-12-16_0930_開発定例.vtt"),
            ("開発定例".into(), "2026-12-16T09:30".into())
        );
    }
}
