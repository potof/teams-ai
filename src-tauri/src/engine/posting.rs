//! Immutable one-time approval tickets never leave the process. IPC receives
//! only a random reference plus the exact destination, body and evidence.
use super::*;
use crate::browser::Outcome;
use std::time::{Duration, Instant};

pub(super) struct Approval {
    nonce: String,
    issued: Instant,
    pub expires: i64,
    origin: String,
    source: String,
    message: String,
    fingerprint: String,
    context: String,
    destination: Identity,
    mode: String,
    text: String,
}
impl Engine {
    pub(super) fn prepare(&mut self, req: &Value) -> Result<Value> {
        ensure!(
            self.w.config.allow_posting,
            "投稿機能はオフです。設定で承認付きの投稿を有効にしてください。"
        );
        ensure!(!self.manual, "Teams の操作を終了してください。");
        let mode = field(req, "mode")?;
        ensure!(
            matches!(mode, "reply" | "like" | "share"),
            "対象外の操作です。"
        );
        let origin = field(req, "id")?;
        let text = if mode == "like" {
            "いいね".into()
        } else {
            let body = field(req, "text")?.replace("\r\n", "\n");
            let text = clean(&body, 4000);
            ensure!(
                !text.is_empty() && text == body.trim(),
                "本文を1〜4,000文字で入力してください。"
            );
            ensure!(
                !text.contains([
                    '\u{202a}', '\u{202b}', '\u{202d}', '\u{202e}', '\u{2066}', '\u{2067}',
                    '\u{2068}'
                ]),
                "表示方向を変更する制御文字を削除してください。"
            );
            text
        };
        let (source, target, fp) = if mode == "share" {
            let note = self
                .w
                .notes
                .iter()
                .find(|n| n.id == origin)
                .context("議事録が見つかりません。")?;
            let id = field(req, "source")?;
            ensure!(
                note.source.is_empty() || note.source == id,
                "元の会議チャットのみ指定できます。"
            );
            let source = &self.w.sources[self.id_index(id)?];
            ensure!(
                source.meeting && !source.identity.channel,
                "会議チャットを選択してください。"
            );
            let m = source
                .messages
                .last()
                .context("会議チャットを同期してください。")?;
            (source, m.id.clone(), m.signature())
        } else {
            let item = &self.w.items[self.item_index(origin)?];
            ensure!(
                !item.stale && item.status == "open",
                "最新の未対応項目から操作してください。"
            );
            let source = &self.w.sources[self.id_index(&item.source)?];
            (source, item.message.clone(), item.fingerprint.clone())
        };
        ensure!(
            source.enabled && source.identity.verified(),
            "会話が未登録または停止中です。"
        );
        ensure!(!self.w.deliveries.iter().any(|d|d.source==source.id&&matches!(d.state.as_str(),"unknown"|"sending")),"この会話の送信結果が未確認です。先に履歴を確認してください。");
        let m = source
            .messages
            .iter()
            .find(|m| m.id == target && m.signature() == fp)
            .context("原文を確認できません。同期してください。")?;
        ensure!(
            mode != "like" || !m.mine,
            "自分の投稿にはリアクションできません。"
        );
        let sig = digest(&(origin, &source.id, &target, mode, &text));
        ensure!(!self.w.deliveries.iter().any(|d|d.signature==sig&&matches!(d.state.as_str(),"confirmed"|"verified")),"同じ内容の送信をすでに確認しています。");
        if self.mode != Mode::Demo {
            let settings = browser::selectors(&self.config_dir())?;
            self.driver(&settings).fresh(source, &target, &fp)?;
        }
        let ticket = Approval {
            nonce: uid(),
            issued: Instant::now(),
            expires: now() + 90,
            origin: origin.into(),
            source: source.id.clone(),
            message: target,
            fingerprint: fp,
            context: source.latest.clone(),
            destination: source.identity.clone(),
            mode: mode.into(),
            text,
        };
        let preview = json!({"nonce":ticket.nonce,"expires":ticket.expires,"identity":ticket.destination,"mode":ticket.mode,
            "text":ticket.text,"target":m,"source":ticket.source,"id":origin,"recent":source.messages.iter().rev().take(3).collect::<Vec<_>>()});
        self.approval = Some(ticket);
        Ok(preview)
    }
    pub(super) fn confirm(&mut self, req: &Value) -> Result<Value> {
        let ticket = self
            .approval
            .take()
            .context("承認が無効です。内容を再確認してください。")?;
        ensure!(
            field(req, "nonce")? == ticket.nonce
                && flag(req, "approved")
                && ticket.issued.elapsed() < Duration::from_secs(90)
                && now() <= ticket.expires,
            "承認を確認できません。有効期限は90秒です。"
        );
        ensure!(
            !self.manual && self.w.config.allow_posting,
            "送信を中断しました。"
        );
        let source_index = self.id_index(&ticket.source)?;
        let s = &self.w.sources[source_index];
        ensure!(
            s.identity == ticket.destination && s.latest == ticket.context && s.enabled,
            "会話が変更されました。もう一度確認してください。"
        );
        let settings = browser::selectors(&self.config_dir())?;
        let page = if self.mode == Mode::Demo {
            None
        } else {
            Some(
                self.driver(&settings)
                    .fresh(s, &ticket.message, &ticket.fingerprint)?,
            )
        };
        let position = if ticket.mode == "share" {
            None
        } else {
            Some(self.item_index(&ticket.origin)?)
        };
        let id = uid();
        let signature = digest(&(
            &ticket.origin,
            &ticket.source,
            &ticket.message,
            &ticket.mode,
            &ticket.text,
        ));
        if let Some(n) = position {
            let it = &mut self.w.items[n];
            ensure!(
                it.status == "open" && !it.stale && it.fingerprint == ticket.fingerprint,
                "項目が更新されました。"
            );
            it.status = "sending".into();
        }
        self.checked()?;
        ensure!(
            ticket.issued.elapsed() < Duration::from_secs(90),
            "承認の有効期限が過ぎました。"
        );
        self.w.deliveries.insert(
            0,
            Delivery {
                id: id.clone(),
                item: ticket.origin.clone(),
                source: ticket.source,
                mode: ticket.mode.clone(),
                state: "sending".into(),
                signature,
                pending_text: ticket.text.clone(),
                ts: now(),
                reason: String::new(),
            },
        );
        self.w.log("承認を記録", "実行前の記録を保存", &id);
        self.save()?; // no click, text insertion or reaction before this transaction commits
        let result = if let Some(page) = page {
            self.driver(&settings)
                .deliver(&page, &ticket.message, &ticket.mode, &ticket.text)
        } else {
            Outcome::Confirmed
        };
        let (state, status, reason) = match result {
            Outcome::Confirmed => (
                "confirmed",
                "done",
                if self.mode == Mode::Demo {
                    "サンプルで承認しました。実際の送信はありません。"
                } else {
                    "Teams の画面で反映を確認しました。"
                }
                .to_string(),
            ),
            Outcome::Refused(msg) => ("refused", "open", msg),
            Outcome::Unknown => (
                "unknown",
                "unknown",
                "反映を確認できません。再送せず、Teams の履歴と下書きを確認してください。".into(),
            ),
        };
        if let Some(n) = position {
            let it = &mut self.w.items[n];
            it.status = status.into();
            it.updated = now();
            if ticket.mode != "like" {
                it.draft = ticket.text;
                it.draft_edited = true;
            }
        }
        if state == "confirmed" && position.is_some() {
            self.w.reviewed_item(&ticket.origin);
        }
        if state != "unknown" {
            self.w.deliveries[0].pending_text.clear();
        }
        self.w.deliveries[0].state = state.into();
        self.w.deliveries[0].reason = reason.clone();
        if self.mode != Mode::Demo && state != "refused" {
            let s = &mut self.w.sources[source_index];
            s.coverage = "refresh".into();
            s.reason = "投稿後の再取得が必要です。".into();
        }
        self.w.log(
            match ticket.mode.as_str() {
                "like" => "リアクション",
                "share" => "議事録の共有",
                _ => "返信",
            },
            &reason,
            &id,
        );
        Ok(json!({"state":state,"reason":reason}))
    }
    pub(super) fn resolve(&mut self, req: &Value) -> Result<Value> {
        let id = field(req, "id")?;
        let d = self
            .w
            .deliveries
            .iter_mut()
            .find(|d| d.id == id && d.state == "unknown")
            .context("未確認の操作がありません。")?;
        let sent = req["sent"]
            .as_bool()
            .context("Teams の履歴を確認してください。")?;
        d.pending_text.clear();
        d.state = if sent { "verified" } else { "not_sent" }.into();
        d.reason = if sent {
            "本人が反映を確認しました。"
        } else {
            "本人が未反映を確認しました。自動再送はしません。"
        }
        .into();
        if let Some(it) = self.w.items.iter_mut().find(|it| it.id == d.item) {
            it.status = if sent { "done" } else { "open" }.into();
            it.updated = now();
        }
        let reason = d.reason.clone();
        if sent {
            let item = d.item.clone();
            self.w.reviewed_item(&item);
        }
        self.w.log("送信結果を確認", &reason, id);
        Ok(Value::Null)
    }
}
