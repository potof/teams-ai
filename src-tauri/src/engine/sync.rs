use super::*;
use crate::{analysis, browser::Scan};
use std::collections::HashSet;

impl Engine {
    pub(super) fn register(&mut self, req: &Value) -> Result<Value> {
        ensure!(
            (self.manual || self.docked) && self.mode != Mode::Demo,
            "Teams で登録したい会話を開いてください。"
        );
        ensure!(
            !self.w.config.user.trim().is_empty(),
            "最初に設定で自分の Teams 表示名を登録してください。"
        );
        let expected: Identity = serde_json::from_value(req["identity"].clone())
            .context("会話の識別情報がありません。")?;
        let settings = browser::selectors(&self.config_dir())?;
        let page = self.driver(&settings).read(None)?;
        ensure!(
            page.identity == expected,
            "会話が切り替わりました。登録内容を再確認してください。"
        );
        let verified = expected.verified();
        let enabled = verified && flag(req, "enabled");
        ensure!(
            verified || flag(req, "once"),
            "識別情報が不足しています。表示中の発言の一時取り込みのみ可能です。"
        );
        if verified {
            ensure!(
                self.w
                    .sources
                    .iter()
                    .filter(|s| s.identity.verified())
                    .all(|s| s.identity.account == expected.account
                        && s.identity.tenant == expected.tenant),
                "別のアカウントまたは組織の会話は同時に登録できません。"
            );
        }
        let old = self.w.sources.iter().position(|s| s.identity == expected);
        let idx = if let Some(i) = old {
            i
        } else {
            ensure!(
                self.w.sources.len() < MAX_SOURCES,
                "会話の上限に達しました。使用していない会話を解除してください。"
            );
            self.w.sources.push(Source {
                id: uid(),
                identity: expected,
                ..Default::default()
            });
            self.w.sources.len() - 1
        };
        let source = &mut self.w.sources[idx];
        source.enabled = enabled;
        source.group = clean(&string(req, "group"), 60);
        source.meeting = flag(req, "meeting");
        let id = source.id.clone();
        let missing =
            !source.anchor.is_empty() && !page.messages.iter().any(|m| m.id == source.anchor);
        let partial = page.partial
            || !page.end
            || !verified
            || page
                .messages
                .iter()
                .any(|m| !m.stable || m.author.is_empty());
        let (coverage, reason) = if missing {
            (
                "gap",
                "前回の確認位置を特定できません。もう一度同期してください。",
            )
        } else if partial {
            (
                "partial",
                "表示できた範囲だけを取り込みました。自動送信はできません。",
            )
        } else {
            (
                "initial",
                "初回は表示範囲から取得しました。過去の全履歴は対象外です。",
            )
        };
        let anchor = if missing || !page.end {
            source.anchor.clone()
        } else {
            page.messages.last().unwrap().id.clone()
        };
        let scan = Scan {
            latest: page.fingerprint(),
            messages: page.messages,
            anchor,
            coverage: coverage.into(),
            reason: reason.into(),
        };
        // Inspect has already hidden the child. Keep the manual lock until
        // ingestion succeeds so the user can correct a failure or go back.
        if !self.docked {
            self.host.show(false)?;
        }
        let n = self.ingest(idx, scan)?;
        self.manual = false;
        self.w.log("会話を登録", &format!("新規・更新 {n} 件"), &id);
        Ok(json!({"id":id,"count":n}))
    }

    fn ingest(&mut self, i: usize, scan: Scan) -> Result<usize> {
        // An invalid rules file must never mark unanalysed messages as seen.
        let policy = Policy::load(&self.config_dir())?;
        let source = &mut self.w.sources[i];
        let t = now();
        source.last_attempt = t;
        source.last_success = t;
        source.range_start = scan
            .messages
            .first()
            .map(|m| m.time.clone())
            .unwrap_or_default();
        source.range_end = scan
            .messages
            .last()
            .map(|m| m.time.clone())
            .unwrap_or_default();
        source.latest = scan.latest;
        source.anchor = scan.anchor;
        source.coverage = scan.coverage;
        source.reason = scan.reason;
        let mut changed = HashSet::new();
        let mut incoming = Vec::new();
        let mut received = HashSet::new();
        // The timestamps in the DOM can be localized. Preserve DOM order, using
        // the first observation time solely for local retention.
        for mut m in scan.messages {
            if !received.insert(m.id.clone()) {
                continue;
            }
            let fp = m.signature();
            let old = source.messages.iter().find(|p| p.id == m.id);
            if old.is_none() && source.observed.contains(&fp) {
                continue;
            }
            m.seen = old.map(|m| m.seen).unwrap_or(t);
            if old.is_none_or(|p| p.signature() != fp) {
                m.changed = t;
                m.review = if m.mine { String::new() } else { uid() };
                changed.insert(m.id.clone());
                source.observed.push(fp.clone());
                for item in self.w.items.iter_mut().filter(|it| {
                    it.source == source.id && it.message == m.id && it.fingerprint != fp
                }) {
                    item.stale = true;
                }
            } else if let Some(p) = old {
                m.changed = p.changed;
                m.review.clone_from(&p.review);
            }
            incoming.push(m);
        }
        source.messages.retain(|m| !received.contains(&m.id));
        source.messages.extend(incoming);
        source
            .messages
            .drain(..source.messages.len().saturating_sub(MAX_MESSAGES));
        source
            .observed
            .drain(..source.observed.len().saturating_sub(MAX_MESSAGES * 3));
        source.count = changed.len();
        source.changes = source
            .messages
            .iter()
            .filter(|m| changed.contains(&m.id))
            .map(|m| m.id.clone())
            .collect();
        for item in self.w.items.iter_mut().filter(|x| x.source == source.id) {
            let Some(idx) = source.messages.iter().position(|m| m.id == item.message) else {
                item.stale = true;
                continue;
            };
            let current = &source.messages[idx];
            if !item.stale && matches!(item.kind.as_str(), "waiting" | "reply" | "check") {
                if let Some(later) = source.messages[idx + 1..]
                    .iter()
                    .find(|v| v.thread == current.thread && v.mine != current.mine)
                {
                    item.response = later.id.clone();
                }
            }
        }
        if !changed.is_empty() {
            self.findings(i, &changed, false, &policy);
        }
        Ok(changed.len())
    }

    pub(super) fn analyze(&mut self, id: &str) -> Result<Value> {
        ensure!(!self.manual, "Teams の操作を終了してください。");
        let i = self.id_index(id)?;
        let source = &self.w.sources[i];
        if self.mode == Mode::Demo {
            return Ok(json!({"count":0}));
        }
        let ids = source
            .messages
            .iter()
            .map(|m| m.id.clone())
            .collect::<HashSet<_>>();
        ensure!(!ids.is_empty(), "保持期間内のメッセージがありません。");
        let policy = Policy::load(&self.config_dir())?;
        let count = self.findings(i, &ids, true, &policy);
        self.w.log("会話を再解析", &format!("候補 {count} 件"), id);
        Ok(json!({"count":count}))
    }
    fn findings(&mut self, i: usize, ids: &HashSet<String>, force: bool, policy: &Policy) -> usize {
        let source = &self.w.sources[i];
        let cfg = &self.w.config;
        let model_result = if cfg.use_ai {
            Some(self.model().and_then(|model| {
                analysis::model_items(
                    source,
                    cfg,
                    policy,
                    ids,
                    &model.context("AI が未設定です。")?,
                )
            }))
        } else {
            None
        };
        let mut warning = None;
        let found = match model_result {
            Some(Ok(items)) => items,
            other => {
                if let Some(Err(e)) = other {
                    warning = Some(format!("{} ローカルで抽出しました。", e));
                }
                analysis::local_items(source, cfg, &policy.rules, ids)
            }
        };
        if let Some(message) = warning {
            self.w.last_error = message.clone();
            let id = source.id.clone();
            self.w.log("AI 解析", &message, &id);
        }
        let source = &self.w.sources[i];
        let count = found.len();
        for mut next in found {
            if let Some(idx) = source.messages.iter().position(|m| m.id == next.message) {
                let current = &source.messages[idx];
                if matches!(next.kind.as_str(), "reply" | "waiting" | "check") {
                    if let Some(m) = source.messages[idx + 1..]
                        .iter()
                        .find(|m| m.thread == current.thread && m.mine != current.mine)
                    {
                        next.response = m.id.clone();
                    }
                }
                if next.kind == "waiting" {
                    // A speaker in a group is not necessarily the recipient.
                    next.author = source.identity.title.clone();
                }
            }
            if let Some(old) = self.w.items.iter_mut().find(|it| {
                it.source == next.source
                    && it.message == next.message
                    && it.fingerprint == next.fingerprint
            }) {
                old.stale = false;
                if force && matches!(old.status.as_str(), "open" | "held") {
                    next.id = old.id.clone();
                    next.status = old.status.clone();
                    next.snooze_until = old.snooze_until;
                    next.created = old.created;
                    next.follow_up = old.follow_up.clone();
                    next.response = old.response.clone();
                    if old.draft_edited {
                        next.draft = old.draft.clone();
                        next.draft_edited = true;
                    }
                    *old = next;
                }
            } else {
                self.w.items.insert(0, next)
            }
        }
        count
    }
    pub(super) fn sync(&mut self, id: &str, recap: bool) -> Result<Value> {
        ensure!(
            !self.manual,
            "Teams を手動で操作中です。戻ってから同期してください。"
        );
        if self.mode == Mode::Demo {
            self.w.last_sync = now();
            self.w.log("サンプルの同期", "通信は行いません。", "");
            return Ok(json!({"count":0,"failed":0,"notes":0}));
        }
        self.w.last_error.clear();
        let selectors = browser::selectors(&self.config_dir())?;
        let mut count = 0;
        let mut failed = 0;
        let before = self.w.notes.len();
        let mut first_error = String::new();
        if id.is_empty() {
            if let Err(e) = self.watch() {
                first_error = e.to_string();
                failed += 1;
                self.w.log("取り込みを中断", &first_error, "");
            }
        } else {
            self.id_index(id)?;
        }
        for i in 0..self.w.sources.len() {
            self.checked()?;
            let s = &self.w.sources[i];
            if (!id.is_empty() && s.id != id) || !s.enabled {
                continue;
            }
            let key = s.id.clone();
            let result = self
                .driver(&selectors)
                .scan(s)
                .and_then(|scan| self.ingest(i, scan));
            match result {
                Ok(n) => {
                    count += n;
                    let s = &self.w.sources[i];
                    if matches!(s.coverage.as_str(), "partial" | "gap") {
                        failed += 1;
                        if first_error.is_empty() {
                            first_error = s.reason.clone();
                        }
                    }
                    if s.meeting
                        && (recap
                            || (self.w.config.auto_recap
                                && (s.recap_checked + 3600 < now()
                                    || s.last_recap.is_empty()
                                    || n > 0)))
                    {
                        let result = self.fetch_recap(i, &selectors);
                        let s = &mut self.w.sources[i];
                        s.recap_checked = now();
                        if let Err(e) = result {
                            s.recap_status = e.to_string();
                            if first_error.is_empty() {
                                first_error = e.to_string();
                            }
                            failed += 1;
                            self.w.log("文字起こしを確認", &e.to_string(), &key);
                        }
                    }
                }
                Err(e) => {
                    let s = &mut self.w.sources[i];
                    s.last_attempt = now();
                    s.coverage = "error".into();
                    s.reason = e.to_string();
                    s.count = 0;
                    s.changes.clear();
                    if first_error.is_empty() {
                        first_error = s.reason.clone();
                    }
                    failed += 1;
                    self.w.log("取得を中断", &e.to_string(), &key);
                }
            }
            self.save()?;
        }
        self.w.last_sync = now();
        if !first_error.is_empty() {
            self.w.last_error = first_error
        }
        let notes = self.w.notes.len() - before;
        self.w.log(
            "同期",
            &format!("新規・更新 {count} 件　議事録 {notes} 件　要確認 {failed} 件"),
            id,
        );
        self.w.prune(now());
        Ok(json!({"count":count,"failed":failed,"notes":notes}))
    }
}

// No navigation, activation, receipt manipulation or automatic scrolling.
// Badge counts are volatile and never become fabricated messages or tasks.
impl Engine {
    pub(crate) fn observe(&mut self) {
        self.monitor = match self.observe_once() {
            Ok(info) => info,
            Err(e) => json!({"at":now(),"error":clean(&e.to_string(),160)}),
        }
    }

    fn observe_once(&mut self) -> Result<Value> {
        let settings = browser::selectors(&self.config_dir())?;
        let allowed = self
            .w
            .sources
            .iter()
            .filter(|s| s.enabled && s.identity.verified())
            .map(|s| &s.identity)
            .collect::<Vec<_>>();
        let mut data = self.driver(&settings).observe(&allowed)?;
        let mut info = json!({"at":now()});
        for name in ["rows", "unread", "mentioned"] {
            info[name] = json!(data["signals"][name]
                .as_u64()
                .filter(|n| *n <= 100000)
                .context("一覧の表示件数を確認できません。")?);
        }
        if let (Some(key), Some(stamps)) = (
            data["signals"]["meetingKey"].as_str(),
            data["signals"]["stamps"].as_array(),
        ) {
            if let Some(src) =
                self.w.sources.iter_mut().find(|s| {
                    s.meeting && s.enabled && s.identity.verified() && s.identity.key == key
                })
            {
                let before = src.occurrences.clone();
                src.occurrences.extend(
                    stamps
                        .iter()
                        .take(50)
                        .filter_map(|stamp| browser::meeting_time(stamp.as_str()?).ok()),
                );
                src.occurrences.sort_unstable_by(|a, b| b.cmp(a));
                src.occurrences.dedup();
                src.occurrences.truncate(100);
                if before != src.occurrences {
                    self.save()?;
                }
            }
        }
        if data["page"].is_null() {
            return Ok(info);
        }
        let page: browser::Page = serde_json::from_value(data["page"].take())
            .context("表示中の会話を確認できません。")?;
        let i = self
            .w
            .sources
            .iter()
            .position(|s| s.enabled && s.identity.verified() && s.identity == page.identity)
            .context("登録したアカウント・会話と一致しません。")?;
        let s = &self.w.sources[i];
        page.validate(Some(&s.identity))?;
        info["source"] = json!(s.id);
        if !page.end {
            info["reason"] = json!("最新位置までスクロールすると取り込みを再開します。");
            return Ok(info);
        }
        let latest = page.fingerprint();
        if s.latest == latest {
            return Ok(info);
        }
        let missing = !s.anchor.is_empty() && !page.messages.iter().any(|m| m.id == s.anchor);
        let partial = page.partial
            || page
                .messages
                .iter()
                .any(|m| !m.stable || m.author.is_empty());
        let (coverage, reason) = if missing || (s.anchor.is_empty() && !s.messages.is_empty()) {
            (
                "gap",
                "前回の位置を確認できません。必要な場合だけ手動で同期してください。",
            )
        } else if partial {
            ("partial", "画面から一部の発言のみ取得しました。")
        } else {
            ("ok", "表示範囲を確認しました。")
        };
        let anchor = if coverage == "ok" {
            page.messages.last().unwrap().id.clone()
        } else {
            s.anchor.clone()
        };
        let scan = Scan {
            messages: page.messages,
            latest,
            anchor,
            coverage: coverage.into(),
            reason: reason.into(),
        };
        let result = self.ingest(i, scan).and_then(|n| {
            self.save()?;
            Ok(n)
        });
        if result.is_err() {
            let (w, token) = self.store.load()?;
            self.w = w;
            self.token = token;
        }
        info["changed"] = json!(result?);
        Ok(info)
    }
}
