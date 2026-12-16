use super::*;

fn reference(req: &Value) -> Result<String> {
    let title = clean(field(req, "title")?, 200);
    ensure!(!title.is_empty(), "件名を入力してください。");
    Ok(title)
}
fn deadline(req: &Value) -> Result<String> {
    let due = string(req, "due");
    ensure!(date_ok(&due), "期限を確認してください。");
    Ok(due)
}
impl Engine {
    pub(super) fn review(&mut self, req: &Value) -> Result<Value> {
        let versions = req["versions"]
            .as_array()
            .context("対象の発言を選択してください。")?;
        ensure!(
            (1..=MAX_MESSAGES * MAX_SOURCES).contains(&versions.len()),
            "対象の発言を確認してください。"
        );
        let selected = versions
            .iter()
            .filter_map(Value::as_str)
            .filter(|token| token.len() == 32)
            .collect::<std::collections::HashSet<_>>();
        let mut count = 0;
        for m in self.w.sources.iter_mut().flat_map(|s| &mut s.messages) {
            if selected.contains(m.review.as_str()) {
                m.review.clear();
                count += 1;
            }
        }
        // A newer edit or arrival must not be cleared by reviewing an older list.
        ensure!(
            count > 0,
            "発言が更新されています。もう一度確認してください。"
        );
        self.w.log(
            "発言を確認",
            &format!("{count} 件をアプリ内で確認済みに変更"),
            "",
        );
        Ok(json!({"count":count}))
    }

    pub(super) fn change_source(&mut self, req: &Value) -> Result<Value> {
        let id = field(req, "id")?;
        let n = self.id_index(id)?;
        let action = field(req, "action")?;
        let source = &mut self.w.sources[n];
        match action {
            "enable" => {
                let enabled = flag(req, "enabled");
                ensure!(
                    !enabled || source.identity.verified(),
                    "一時取り込みした会話は、自動取得の対象にできません。"
                );
                source.enabled = enabled;
                if enabled {
                    source.coverage = "refresh".into();
                    source.reason = "再取得が必要です。".into();
                }
            }
            "update" => {
                source.group = clean(&string(req, "group"), 60);
                source.meeting = flag(req, "meeting");
            }
            "baseline" => {
                ensure!(
                    source.coverage == "gap",
                    "確認位置の更新は未取得区間がある場合のみ使用できます。"
                );
                source.anchor.clear();
                source.coverage = "refresh".into();
                source.reason = "次の取得位置を基準にします。".into();
            }
            "forget" => {
                ensure!(
                    !self.w.deliveries.iter().any(
                        |d| d.source == id && matches!(d.state.as_str(), "sending" | "unknown")
                    ),
                    "送信結果を確認してから解除してください。"
                );
                self.w.sources.remove(n);
                self.w.items.retain(|it| it.source != id);
                for note in &mut self.w.notes {
                    if note.source == id {
                        note.source.clear()
                    }
                }
            }
            _ => bail!("会話の設定を確認してください。"),
        }
        self.w.log(
            "対象の変更",
            match action {
                "forget" => "会話と解析結果を削除",
                "baseline" => "取得の基準を更新",
                _ => "監視設定を更新",
            },
            id,
        );
        Ok(Value::Null)
    }

    /// Preserve an unclassified message as a traceable source for a manual task.
    fn pin(&mut self, req: &Value) -> Result<String> {
        let s = &self.w.sources[self.id_index(field(req, "id")?)?];
        let mid = field(req, "message")?;
        let m = s
            .messages
            .iter()
            .find(|m| m.id == mid)
            .context("メッセージを確認できません。")?;
        let fp = m.signature();
        ensure!(
            fp == field(req, "signature")?,
            "発言が更新されています。最新の原文を確認してください。"
        );
        if let Some(it) = self
            .w
            .items
            .iter()
            .find(|x| x.source == s.id && !x.stale && x.fingerprint == fp)
        {
            return Ok(it.id.clone());
        }
        let id = uid();
        self.w.items.insert(
            0,
            Item {
                id: id.clone(),
                source: s.id.clone(),
                message: m.id.clone(),
                fingerprint: fp,
                author: m.author.clone(),
                kind: if m.mine { "promise" } else { "reply" }.into(),
                title: clean(&m.text, 52),
                summary: clean(&m.text, 350),
                via: "manual".into(),
                tag: "手動追加".into(),
                // A manual reference does not imply a reply is required.
                status: "done".into(),
                updated: now(),
                created: now(),
                ..Default::default()
            },
        );
        self.w.log("メッセージ", "手動で追加", &id);
        Ok(id)
    }
    pub(super) fn change_item(&mut self, req: &Value) -> Result<Value> {
        let id = field(req, "id")?;
        let idx = self.item_index(id)?;
        let it = &mut self.w.items[idx];
        ensure!(
            !matches!(it.status.as_str(), "unknown" | "sending"),
            "送信結果を先に確認してください。"
        );
        let action = field(req, "action")?;
        let label = match action {
            "draft" => {
                let text = field(req, "text")?;
                ensure!(text.chars().count() <= 4000, "返信案は4,000文字以内です。");
                it.draft = clean(text, 4000);
                it.draft_edited = true;
                "下書きを保存"
            }
            "held" => {
                let until = req["until"].as_i64().unwrap_or_default();
                ensure!(
                    until == 0 || until > now() && until <= now() + 366 * DAY,
                    "保留期間を確認してください。"
                );
                it.status = "held".into();
                it.snooze_until = until;
                "保留"
            }
            "done" | "open" | "ignored" => {
                it.status = action.into();
                it.snooze_until = 0;
                match action {
                    "open" => "未対応に戻す",
                    "done" => "対応済み",
                    _ => "対応不要",
                }
            }
            "remind" => {
                ensure!(it.kind == "waiting", "相手待ちの項目を選んでください。");
                it.follow_up = deadline(req)?;
                "確認予定を更新"
            }
            _ => bail!("操作を確認してください。"),
        };
        it.updated = now();
        if matches!(action, "done" | "ignored" | "held") {
            self.w.reviewed_item(id);
        }
        self.w.log("項目を更新", label, id);
        Ok(Value::Null)
    }
    pub(super) fn change_task(&mut self, req: &Value) -> Result<Value> {
        let id = string(req, "id");
        let mut origin = string(req, "origin");
        let action = field(req, "action")?;
        let idx = self.w.tasks.iter().position(|x| x.id == id);
        let t = now();
        let mut task = if action == "create" {
            ensure!(self.w.tasks.len() < 20000, "TODO の上限に達しました。");
            Task {
                id: uid(),
                created: t,
                ..Default::default()
            }
        } else {
            let i = idx.context("該当の TODO が見つかりません。")?;
            if let Some(before) = req["expected_done"].as_bool() {
                ensure!(
                    self.w.tasks[i].done == before,
                    "TODO の状態が変わっています。"
                );
            }
            self.w.tasks[i].clone()
        };
        let date = local(t).format("%m/%d %H:%M").to_string();
        let detail = match action {
            "create" | "update" => {
                let title = reference(req)?;
                let due = deadline(req)?;
                if action == "create" && !flag(req, "allow_duplicate") {
                    if let Some(duplicate) = self
                        .w
                        .tasks
                        .iter()
                        .find(|x| !x.done && normalized(&x.title) == normalized(&title))
                    {
                        return Ok(json!({"duplicate":duplicate.id}));
                    }
                }
                task.title = title;
                let detail = if action == "create" {
                    "作成".into()
                } else if task.due != due {
                    let label = |s: &str| {
                        if s.is_empty() {
                            "未定".to_string()
                        } else {
                            s.replace('T', " ")
                        }
                    };
                    format!("期限を変更　{} → {}", label(&task.due), label(&due))
                } else {
                    "内容を更新".into()
                };
                task.due = due;
                task.group = clean(&string(req, "group"), 60);
                task.memo = clean(&string(req, "memo"), 4000);
                task.requester = clean(&string(req, "requester"), 140);
                let steps: Vec<Step> =
                    serde_json::from_value(req["steps"].clone()).unwrap_or_default();
                ensure!(steps.len() <= 80, "サブタスクは80件までです。");
                task.steps = steps
                    .into_iter()
                    .map(|step| Step {
                        title: clean(&step.title, 200),
                        done: step.done,
                    })
                    .filter(|s| !s.title.is_empty())
                    .collect();
                detail
            }
            "link" => "参照元を追加".into(),
            "done" => {
                task.done = flag(req, "done");
                if task.done {
                    "完了".into()
                } else {
                    "再開".into()
                }
            }
            "step" => {
                let n = req["index"]
                    .as_u64()
                    .context("サブタスクを選択してください。")?;
                let step = task
                    .steps
                    .get_mut(n as usize)
                    .context("サブタスクが見つかりません。")?;
                step.done = flag(req, "done");
                "サブタスクを更新".into()
            }
            "remove" => {
                self.w.tasks.remove(idx.unwrap());
                self.w.log("TODO", "削除", &task.id);
                return Ok(Value::Null);
            }
            _ => bail!("TODO の操作を確認してください。"),
        };
        if !req["raw"].is_null() {
            ensure!(
                matches!(action, "link" | "create"),
                "登録方法を確認してください。"
            );
            let pinned = self.pin(&req["raw"])?;
            if flag(req, "review") {
                let raw = &req["raw"];
                let token = field(raw, "review")?;
                let source = &self.w.sources[self.id_index(field(raw, "id")?)?];
                ensure!(
                    !token.is_empty()
                        && source
                            .messages
                            .iter()
                            .any(|m| m.review == token && m.id == raw["message"]),
                    "発言の確認状態が変わりました。最新の原文を確認してください。"
                );
            }
            ensure!(
                origin.is_empty() || pinned == origin,
                "参照元が更新されています。"
            );
            origin = pinned;
        }
        if !origin.is_empty() && matches!(action, "link" | "create" | "update") {
            ensure!(
                self.w.items.iter().any(|it| it.id == origin)
                    || self.w.notes.iter().any(|note| note.id == origin),
                "参照元を確認してください。"
            );
            if !req["suggestion"].is_null() {
                let s: Suggestion = serde_json::from_value(req["suggestion"].clone())
                    .context("候補を確認してください。")?;
                ensure!(
                    self.w
                        .items
                        .iter()
                        .any(|i| i.id == origin && !i.stale && i.suggestions.contains(&s))
                        || self
                            .w
                            .notes
                            .iter()
                            .any(|n| n.id == origin && n.actions.contains(&s)),
                    "候補が更新されています。最新の内容を確認してください。"
                );
                let accepted = (origin.clone(), s.title);
                if !task.accepted.contains(&accepted) {
                    task.accepted.push(accepted);
                }
            }
            if !task.origins.contains(&origin) {
                task.origins.push(origin.clone())
            }
            if let Some(it) = self
                .w
                .items
                .iter_mut()
                .find(|it| it.id == origin && it.kind == "promise" && it.status == "open")
            {
                it.status = "done".into();
                it.updated = t;
            }
        }
        if flag(req, "review") && !req["raw"].is_null() {
            self.w.reviewed_item(&origin);
        }
        task.updated = t;
        task.changes.insert(0, format!("{date}　{detail}"));
        task.changes.truncate(50);
        let saved = json!({"id":task.id});
        self.w.log("TODO", &detail, &task.id);
        match idx {
            None => self.w.tasks.insert(0, task),
            Some(n) => self.w.tasks[n] = task,
        }
        Ok(saved)
    }
}
