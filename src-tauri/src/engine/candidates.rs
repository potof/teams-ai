//! Suggestions are derived from local records. The renderer selects opaque
//! keys, never a set of unverified task creation commands.
use super::*;
use std::collections::{HashMap, HashSet};

#[derive(serde::Serialize)]
pub(super) struct Candidate {
    key: String,
    #[serde(skip)]
    token: String,
    hidden: bool,
    origin: String,
    meeting: bool,
    requester: String,
    group: String,
    suggestion: Suggestion,
    duplicate: Option<String>,
}

impl Engine {
    pub(super) fn candidates(&self) -> Vec<Candidate> {
        let hidden: HashSet<_> = self.w.hidden_candidates.iter().collect();
        let mut linked = HashSet::new();
        let mut active = HashMap::new();
        for task in &self.w.tasks {
            let title = normalized(&task.title);
            for origin in &task.origins {
                linked.insert((origin.as_str(), title.clone()));
            }
            for (origin, accepted) in &task.accepted {
                linked.insert((origin.as_str(), normalized(accepted)));
            }
            if !task.done {
                active.insert(title, task.id.as_str());
            }
        }
        let mut out = Vec::new();
        let mut keys = HashSet::new();
        let mut add = |origin: &str,
                       version: &str,
                       source: &str,
                       meeting: bool,
                       requester: &str,
                       suggestions: &[Suggestion]| {
            let group = self
                .w
                .sources
                .iter()
                .find(|s| s.id == source)
                .map(|s| s.group.as_str())
                .unwrap_or_default();
            for s in suggestions {
                let title = normalized(&s.title);
                if title.is_empty()
                    || !self.w.config.is_user(&s.owner)
                    || linked.contains(&(origin, title.clone()))
                {
                    continue;
                }
                let duplicate = active.get(&title).map(|id| id.to_string());
                let key = digest(&(origin, version, requester, group, s, &duplicate));
                if keys.insert(key.clone()) {
                    let token = digest(&(origin, version, s));
                    out.push(Candidate {
                        hidden: hidden.contains(&token),
                        token,
                        key,
                        origin: origin.into(),
                        meeting,
                        requester: requester.into(),
                        group: group.into(),
                        suggestion: s.clone(),
                        duplicate,
                    });
                }
            }
        };
        for i in &self.w.items {
            if i.status == "open" && !i.stale && i.kind != "waiting" {
                add(
                    &i.id,
                    &i.fingerprint,
                    &i.source,
                    false,
                    &i.author,
                    &i.suggestions,
                );
            }
        }
        // A user-edited Markdown version supersedes the old extracted actions,
        // but is free text. Never resurrect its previous structured actions.
        let mut latest = HashMap::new();
        for n in &self.w.notes {
            let group = (&n.title, &n.started, &n.source);
            let rev = latest.entry(group).or_insert(0);
            *rev = (*rev).max(n.revision);
        }
        for n in &self.w.notes {
            if !n.edited && latest[&(&n.title, &n.started, &n.source)] == n.revision {
                add(&n.id, &n.content_id, &n.source, true, &n.title, &n.actions);
            }
        }
        out.sort_by(|a, b| {
            let due = |c: &Candidate| c.suggestion.due.is_empty();
            due(a)
                .cmp(&due(b))
                .then_with(|| a.suggestion.due.cmp(&b.suggestion.due))
        });
        out
    }

    pub(super) fn candidate_visibility(&mut self, req: &Value) -> Result<Value> {
        let key = field(req, "key")?;
        let hidden = req["hidden"]
            .as_bool()
            .context("候補の状態を確認してください。")?;
        let choice = self
            .candidates()
            .into_iter()
            .find(|c| c.key == key)
            .context("候補が更新されました。")?;
        self.w
            .hidden_candidates
            .retain(|token| token != &choice.token);
        if hidden {
            self.w.hidden_candidates.push(choice.token);
            self.w.hidden_candidates.drain(
                ..self
                    .w
                    .hidden_candidates
                    .len()
                    .saturating_sub(MAX_MESSAGES * MAX_SOURCES),
            );
        }
        self.w.log(
            "TODO 候補",
            if hidden {
                "候補を非表示"
            } else {
                "候補を再表示"
            },
            &choice.origin,
        );
        Ok(Value::Null)
    }

    pub(super) fn task_batch(&mut self, req: &Value) -> Result<Value> {
        let keys = req["keys"]
            .as_array()
            .context("TODO 候補を選択してください。")?;
        ensure!(
            (1..=50).contains(&keys.len()),
            "一度に登録できる候補は1〜50件です。"
        );
        let mut available: HashMap<_, _> = self
            .candidates()
            .into_iter()
            .filter(|c| !c.hidden)
            .map(|c| (c.key.clone(), c))
            .collect();
        let mut ids = Vec::new();
        // Engine::execute persists once and reloads the previous snapshot on
        // any error, including a source edited between selection and submit.
        for key in keys {
            let c = available
                .remove(key.as_str().unwrap_or_default())
                .context("候補が更新されています。選択し直してください。登録は行っていません。")?;
            ensure!(
                c.duplicate.is_none(),
                "同名の TODO があります。既存の作業に追加するか個別に編集してください。"
            );
            let memo = if c.meeting {
                format!("出典　{}　{}", c.requester, c.suggestion.evidence)
            } else {
                String::new()
            };
            let result = self.change_task(&json!({
                "action":"create","origin":c.origin,"title":c.suggestion.title,
                "due":c.suggestion.due,"group":c.group,"requester":c.requester,
                "memo":memo,"suggestion":c.suggestion
            }))?;
            let id = result["id"].as_str().context(
                "同名の候補が含まれます。1件ずつ編集して登録してください。登録は行っていません。",
            )?;
            ids.push(id.to_owned());
        }
        Ok(json!({"ids":ids}))
    }

    pub(super) fn task_prefill(&self, req: &Value) -> Result<Value> {
        let source = &self.w.sources[self.id_index(field(req, "id")?)?];
        let expected: Message =
            serde_json::from_value(req["expected"].clone()).context("発言を選択してください。")?;
        let m = source
            .messages
            .iter()
            .find(|m| m.id == expected.id && m.signature() == expected.signature())
            .context("発言が更新されています。最新の原文を確認してください。")?;
        let signature = m.signature();
        let existing = self
            .w
            .items
            .iter()
            .find(|i| i.source == source.id && !i.stale && i.fingerprint == signature);
        let suggestion = existing
            .and_then(|i| i.suggestions.first())
            .cloned()
            .unwrap_or_else(|| Suggestion {
                title: crate::analysis::task_text(&m.text),
                due: crate::analysis::message_due(m),
                owner: self.w.config.user.clone(),
                evidence: m.id.clone(),
            });
        Ok(json!({
            "raw":{"id":source.id,"message":m.id,"signature":signature,"review":m.review},
            "origin":existing.map(|i|i.id.as_str()).unwrap_or_default(),
            "suggestion":suggestion
        }))
    }
}
