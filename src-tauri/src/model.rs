use anyhow::{ensure, Result};
use chrono::{DateTime, FixedOffset, NaiveDate, NaiveDateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const DAY: i64 = 86_400;
pub const MAX_MESSAGES: usize = 400;
pub const MAX_SOURCES: usize = 50;
pub fn now() -> i64 {
    Utc::now().timestamp()
}
pub fn local(ts: i64) -> DateTime<FixedOffset> {
    DateTime::from_timestamp(ts, 0)
        .unwrap_or_default()
        .with_timezone(&FixedOffset::east_opt(9 * 3600).unwrap())
}
pub fn clean(s: &str, n: usize) -> String {
    s.trim()
        .chars()
        .filter(|c| !c.is_control() || matches!(c, '\n' | '\t'))
        .take(n)
        .collect()
}
pub fn normalized(s: &str) -> String {
    s.split_whitespace().collect::<String>().to_lowercase()
}
pub fn hash(bytes: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(bytes.as_ref()))
}
pub fn digest<T: Serialize>(value: &T) -> String {
    hash(serde_json::to_vec(value).expect("serializable domain type"))
}
pub fn uid() -> String {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).expect("OS random number generator");
    format!("{:032x}", u128::from_le_bytes(b))
}
pub fn date_ok(value: &str) -> bool {
    value.is_empty()
        || (value.len() == 10 && NaiveDate::parse_from_str(value, "%Y-%m-%d").is_ok())
        || (value.len() == 16 && NaiveDateTime::parse_from_str(value, "%Y-%m-%dT%H:%M").is_ok())
}

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(default)]
pub struct Config {
    pub user: String,
    pub aliases: Vec<String>,
    pub organization: String,
    pub interval_minutes: i64,
    pub chat_days: i64,
    pub summary_days: i64,
    pub audit_days: i64,
    pub automatic: bool,
    pub use_ai: bool,
    pub endpoint: String,
    pub model: String,
    pub auth: String,
    pub output_dir: String,
    pub watch_dir: String,
    pub save_transcript: bool,
    pub auto_recap: bool,
    pub allow_posting: bool,
    pub max_scrolls: u8,
    pub start_at_login: bool,
    pub start_today: bool,
}
impl Default for Config {
    fn default() -> Self {
        Self {
            user: String::new(),
            aliases: vec![],
            organization: String::new(),
            interval_minutes: 10,
            chat_days: 30,
            summary_days: 90,
            audit_days: 90,
            automatic: false,
            use_ai: false,
            endpoint: String::new(),
            model: String::new(),
            auth: "bearer".into(),
            output_dir: String::new(),
            watch_dir: String::new(),
            save_transcript: false,
            auto_recap: false,
            allow_posting: false,
            max_scrolls: 5,
            start_at_login: false,
            start_today: true,
        }
    }
}
impl Config {
    pub fn validate(&self) -> Result<()> {
        ensure!(
            (1..=1440).contains(&self.interval_minutes),
            "確認間隔は1〜1440分です。"
        );
        for n in [self.chat_days, self.summary_days, self.audit_days] {
            ensure!((1..=3650).contains(&n), "保存日数は1〜3650日です。");
        }
        ensure!(self.max_scrolls <= 25, "スクロールの回数が多すぎます。");
        ensure!(
            self.user.len() <= 240
                && self.organization.len() <= 320
                && self.aliases.len() <= 20
                && self.aliases.iter().all(|x| x.len() <= 240),
            "ユーザー設定が長すぎます。"
        );
        ensure!(
            self.model.len() <= 240
                && self.endpoint.len() <= 2048
                && matches!(self.auth.as_str(), "bearer" | "api-key" | "none"),
            "AI の接続設定を確認してください。"
        );
        if !self.endpoint.is_empty() {
            crate::ai::endpoint(&self.endpoint)?;
        }
        if self.use_ai {
            ensure!(
                !self.endpoint.is_empty() && !self.model.trim().is_empty(),
                "社内 AI の URL とモデル名が必要です。"
            );
        }
        Ok(())
    }
    pub fn names(&self) -> Vec<String> {
        std::iter::once(&self.user)
            .chain(&self.aliases)
            .map(|x| normalized(x))
            .filter(|x| !x.is_empty())
            .collect()
    }
    pub fn is_user(&self, name: &str) -> bool {
        self.names().contains(&normalized(name))
    }
}

#[derive(Clone, Default, Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(default)]
pub struct Identity {
    /// A display label exposed by Teams in the account control. Not a cookie or token.
    pub account: String,
    pub tenant: String,
    /// Stable conversation identifier exposed by a selected DOM element or a Teams UI link.
    pub key: String,
    pub title: String,
    pub channel: bool,
}
impl Identity {
    pub fn verified(&self) -> bool {
        !self.account.trim().is_empty() && !self.title.trim().is_empty() && !self.key.is_empty()
    }
}

#[derive(Clone, Default, Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(default)]
pub struct Message {
    pub id: String,
    pub author: String,
    pub mine: bool,
    pub time: String,
    pub text: String,
    /// Set only by the host, never read from Teams.
    pub seen: i64,
    /// One opaque review token per incoming version. It never affects the
    /// source signature or the Teams read state.
    pub review: String,
    pub changed: i64,
    pub stable: bool,
    pub thread: String,
}
impl Message {
    pub fn signature(&self) -> String {
        digest(&(
            &self.id,
            &self.author,
            self.mine,
            &self.time,
            &self.text,
            &self.thread,
        ))
    }
}

#[derive(Clone, Default, Serialize, Deserialize, Debug)]
#[serde(default)]
pub struct Source {
    pub id: String,
    pub identity: Identity,
    pub group: String,
    pub enabled: bool,
    pub meeting: bool,
    pub last_attempt: i64,
    pub last_success: i64,
    pub range_start: String,
    pub range_end: String,
    /// A signature or message ID from the last continuous run. Never advance across a gap.
    pub anchor: String,
    pub latest: String,
    pub coverage: String,
    pub reason: String,
    pub count: usize,
    pub last_recap: String,
    pub occurrences: Vec<String>,
    pub recap_status: String,
    pub recap_checked: i64,
    pub messages: Vec<Message>,
    pub observed: Vec<String>,
    /// IDs of new or edited messages in the most recent successful scan.
    pub changes: Vec<String>,
}
#[derive(Clone, Default, Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(default)]
pub struct Suggestion {
    pub title: String,
    pub due: String,
    pub owner: String,
    pub evidence: String,
}
#[derive(Clone, Default, Serialize, Deserialize, Debug)]
#[serde(default)]
pub struct Item {
    pub id: String,
    pub source: String,
    pub message: String,
    pub fingerprint: String,
    pub author: String,
    /// reply | promise | waiting | check
    pub kind: String,
    pub title: String,
    pub summary: String,
    pub draft: String,
    pub tag: String,
    pub urgent: bool,
    pub status: String,
    pub suggestions: Vec<Suggestion>,
    pub created: i64,
    pub updated: i64,
    pub snooze_until: i64,
    pub via: String,
    pub stale: bool,
    pub draft_edited: bool,
    pub like_suggested: bool,
    pub response: String,
    pub follow_up: String,
}
#[derive(Clone, Default, Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(default)]
pub struct Step {
    pub title: String,
    pub done: bool,
}
#[derive(Clone, Default, Serialize, Deserialize, Debug)]
#[serde(default)]
pub struct Task {
    pub id: String,
    pub title: String,
    pub due: String,
    pub requester: String,
    pub group: String,
    pub memo: String,
    pub origins: Vec<String>,
    /// Keep the original suggestion when the user renames or links a task.
    pub accepted: Vec<(String, String)>,
    pub steps: Vec<Step>,
    pub done: bool,
    pub created: i64,
    pub updated: i64,
    pub changes: Vec<String>,
}
#[derive(Clone, Default, Serialize, Deserialize, Debug)]
#[serde(default)]
pub struct Cue {
    pub time: String,
    pub speaker: String,
    pub text: String,
}
#[derive(Clone, Default, Serialize, Deserialize, Debug)]
#[serde(default)]
#[derive(PartialEq, Eq)]
pub struct Point {
    pub text: String,
    pub evidence: String,
}
#[derive(Clone, Default, Serialize, Deserialize, Debug)]
#[serde(default)]
pub struct Note {
    pub id: String,
    pub title: String,
    pub started: String,
    pub source: String,
    pub summary: String,
    pub decisions: Vec<Point>,
    pub open: Vec<Point>,
    pub actions: Vec<Suggestion>,
    pub cues: Vec<Cue>,
    pub via: String,
    pub markdown: String,
    pub path: String,
    pub created: i64,
    pub revision: u32,
    pub content_id: String,
    pub edited: bool,
    pub full_transcript: bool,
}
#[derive(Clone, Default, Serialize, Deserialize, Debug)]
#[serde(default)]
pub struct Audit {
    pub ts: i64,
    pub action: String,
    pub result: String,
    pub reference: String,
}
#[derive(Clone, Default, Serialize, Deserialize, Debug)]
#[serde(default)]
pub struct Delivery {
    pub id: String,
    pub item: String,
    pub source: String,
    pub mode: String,
    pub signature: String,
    /// Only present while a person may need to reconcile an incomplete send.
    pub pending_text: String,
    pub state: String,
    pub ts: i64,
    pub reason: String,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Workspace {
    pub config: Config,
    pub sources: Vec<Source>,
    pub items: Vec<Item>,
    pub tasks: Vec<Task>,
    pub notes: Vec<Note>,
    pub audit: Vec<Audit>,
    pub deliveries: Vec<Delivery>,
    pub last_sync: i64,
    pub import_hashes: Vec<String>,
    /// Hashes bind a dismissal to one version of one suggestion.
    pub hidden_candidates: Vec<String>,
    pub revision: u64,
    pub paused: bool,
    pub last_error: String,
}
impl Workspace {
    pub fn log(&mut self, action: &str, result: &str, reference: &str) {
        self.audit.insert(
            0,
            Audit {
                ts: now(),
                action: action.into(),
                result: result.into(),
                reference: reference.into(),
            },
        );
        self.audit.truncate(2500);
    }
    pub fn reviewed_item(&mut self, item_id: &str) {
        if let Some(item) = self.items.iter().find(|it| it.id == item_id && !it.stale) {
            if let Some(m) = self
                .sources
                .iter_mut()
                .find(|s| s.id == item.source)
                .and_then(|s| {
                    s.messages
                        .iter_mut()
                        .find(|m| m.id == item.message && m.signature() == item.fingerprint)
                })
            {
                m.review.clear();
            }
        }
    }
    pub fn review_count(&self) -> usize {
        self.sources
            .iter()
            .flat_map(|s| s.messages.iter())
            .filter(|m| !m.review.is_empty())
            .count()
    }
    pub fn prune(&mut self, t: i64) {
        let end = t - self.config.chat_days * DAY;
        for source in &mut self.sources {
            source.messages.retain(|x| x.seen >= end);
            source
                .changes
                .retain(|id| source.messages.iter().any(|m| &m.id == id));
        }
        let keep = t - self.config.summary_days * DAY;
        self.items
            .retain(|x| x.updated >= keep || x.status == "unknown" || x.status == "sending");
        for item in &mut self.items {
            if item.status == "held" && item.snooze_until > 0 && item.snooze_until <= t {
                item.status = "open".into();
                item.snooze_until = 0;
            }
            if !self
                .sources
                .iter()
                .any(|s| s.id == item.source && s.messages.iter().any(|m| m.id == item.message))
            {
                item.stale = true;
            }
        }
        self.audit
            .retain(|x| x.ts >= t - self.config.audit_days * DAY);
        self.deliveries.retain(|x| {
            x.ts >= t - self.config.audit_days * DAY
                || matches!(x.state.as_str(), "unknown" | "sending")
        });
    }
    pub fn recover(&mut self) {
        for d in &mut self.deliveries {
            if d.state == "sending" {
                d.state = "unknown".into();
                d.reason = "処理中に終了しました。Teams で確認してください。".into();
            }
        }
        for item in &mut self.items {
            if item.status == "sending" {
                item.status = "unknown".into();
            }
        }
    }
}
