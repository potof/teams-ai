use super::*;
use crate::{
    browser::Download,
    minutes::{Input, MAX_FILE},
};
use std::{
    fs,
    io::{Read, Write},
    time::Duration,
};

pub(super) struct File {
    pub expires: i64,
    ext: String,
    data: Zeroizing<Vec<u8>>,
}
fn extension(filename: &str) -> String {
    Path::new(filename)
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}
fn occurrence(title: &str, started: &str, bytes: &[u8]) -> String {
    digest(&("transcript-v1", title, started, hash(bytes)))
}
fn read(path: &Path) -> Result<Zeroizing<Vec<u8>>> {
    let f = fs::File::open(path).context("文字起こしファイルを開けません。")?;
    ensure!(
        f.metadata()?.is_file() && f.metadata()?.len() <= MAX_FILE as u64,
        "文字起こしは16 MBまでです。"
    );
    let mut bytes = Zeroizing::new(Vec::new());
    f.take(MAX_FILE as u64 + 1).read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= MAX_FILE, "文字起こしは16 MBまでです。");
    Ok(bytes)
}
fn name(path: &Path) -> Result<&str> {
    path.file_name()
        .and_then(|n| n.to_str())
        .context("ファイル名を確認できません。")
}
impl Engine {
    pub(super) fn begin_import(&mut self, req: &Value) -> Result<Value> {
        self.import = None;
        let (filename, data) = if self.mode == Mode::Desktop {
            let Some(p) = self.host.choose("transcript")? else {
                return Ok(Value::Null);
            };
            (name(&p)?.to_string(), read(&p)?)
        } else {
            let filename = field(req, "filename")?;
            let data = match req["bytes"].as_array() {
                Some(bytes) => {
                    ensure!(bytes.len() <= MAX_FILE, "ファイルが大きすぎます。");
                    let blob = bytes
                        .iter()
                        .map(|x| x.as_u64().and_then(|n| u8::try_from(n).ok()))
                        .collect::<Option<Vec<_>>>()
                        .context("ファイルを読み込めません。")?;
                    Zeroizing::new(blob)
                }
                None => Zeroizing::new(field(req, "content")?.as_bytes().to_vec()),
            };
            (filename.to_owned(), data)
        };
        let ext = extension(&filename);
        let cues = minutes::parse(&ext, &data)?;
        let (title, started) = Input::hint(&filename);
        let info = json!({"title":title,"started":started,"count":cues.len(),"filename":filename,
            "preview":cues.iter().take(3).collect::<Vec<_>>()});
        self.import = Some(File {
            data,
            ext,
            expires: now() + 900,
        });
        Ok(info)
    }
    pub(super) fn import(&mut self, req: &Value) -> Result<Value> {
        let file = self
            .import
            .as_ref()
            .filter(|f| f.expires >= now())
            .context("ファイルをもう一度選択してください。")?;
        let source = string(req, "source");
        if !source.is_empty() {
            ensure!(
                self.w.sources[self.id_index(&source)?].meeting,
                "会議チャットを選択してください。"
            );
        }
        let input = Input::new(
            field(req, "title")?,
            &string(req, "started"),
            &source,
            &file.ext,
            &file.data,
        )?;
        let hash = occurrence(&input.title, &input.started, &file.data);
        let result = self.generate(input, flag(req, "force"))?;
        self.record_import(hash);
        self.import = None;
        Ok(result)
    }
    fn record_import(&mut self, id: String) {
        if !self.w.import_hashes.contains(&id) {
            self.w.import_hashes.push(id);
        }
    }
    pub(super) fn watch(&mut self) -> Result<()> {
        let dir = &self.w.config.watch_dir;
        if self.mode == Mode::Demo || dir.is_empty() {
            return Ok(());
        }
        let mut processed = 0;
        let mut last_error = None;
        for file in fs::read_dir(dir).context("取り込みフォルダーを開けません。")? {
            self.checked()?;
            let file = file?;
            if !file.file_type()?.is_file() {
                continue;
            }
            let path = file.path();
            let filename = name(&path)?;
            let ext = extension(filename);
            if filename.starts_with(['~', '.']) || !matches!(ext.as_str(), "docx" | "vtt") {
                continue;
            }
            let info = file.metadata()?;
            if info.len() == 0
                || info.modified()?.elapsed().unwrap_or_default() < Duration::from_secs(5)
            {
                continue;
            }
            // Unchanged files need no disk read on later scans. Only the
            // digest, never the user's path or the transcript, enters the index.
            let file_key = digest(&(
                "watch-v1",
                path.to_string_lossy(),
                info.len(),
                info.modified()?
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default(),
            ));
            if self.w.import_hashes.contains(&file_key) {
                continue;
            }
            let result = (|| -> Result<bool> {
                let bytes = read(&path)?;
                if file.metadata()?.modified()? != info.modified()?
                    || bytes.len() as u64 != info.len()
                {
                    return Ok(false);
                }
                let (title, started) = Input::hint(filename);
                let title = if title.is_empty() { "会議" } else { &title };
                let hash = occurrence(title, &started, &bytes);
                if self.w.import_hashes.contains(&hash) {
                    self.record_import(file_key);
                    return Ok(false);
                }
                let input = Input::new(title, &started, "", &ext, &bytes)?;
                self.generate(input, false)?;
                self.record_import(hash);
                self.record_import(file_key);
                self.save()?;
                Ok(true)
            })();
            match result {
                Err(e) => last_error = Some(e),
                Ok(true) => processed += 1,
                Ok(false) => {}
            }
            if processed >= 10 {
                break;
            }
        }
        if let Some(e) = last_error {
            return Err(e);
        }
        Ok(())
    }
    pub(super) fn fetch_recap(&mut self, i: usize, settings: &Value) -> Result<()> {
        let source = &self.w.sources[i];
        let (started, Download { ext, data }) = self.driver(settings).recap(source)?;
        let data = Zeroizing::new(data);
        let input = Input::new(&source.identity.title, &started, &source.id, &ext, &data)?;
        let fingerprint = occurrence(&input.title, &started, &data);
        let result = self.generate(input, false)?;
        self.record_import(fingerprint);
        let source = &mut self.w.sources[i];
        source.last_recap = started.clone();
        source.recap_status = format!(
            "{}　{}",
            started.replace('T', " "),
            if result["duplicate"] == true {
                "取り込み済み"
            } else {
                "議事録を保存しました。"
            }
        );
        Ok(())
    }
    fn next_revision(&self, title: &str, started: &str, source: &str) -> u32 {
        self.w
            .notes
            .iter()
            .filter(|n| n.title == title && n.started == started && n.source == source)
            .map(|n| n.revision)
            .max()
            .unwrap_or(0)
            + 1
    }
    fn save_note(&mut self, mut note: Note) -> Result<Value> {
        let path = minutes::publish(&note, Path::new(&self.w.config.output_dir))?;
        note.path = path.to_string_lossy().to_string();
        self.w.log(
            "議事録",
            &format!("第{}版を Markdown で保存", note.revision),
            &note.id,
        );
        let result = json!({"id":note.id,"duplicate":false,"via":note.via});
        self.w.notes.insert(0, note);
        Ok(result)
    }
    fn generate(&mut self, input: Input, force: bool) -> Result<Value> {
        if !force {
            if let Some(n) = self
                .w
                .notes
                .iter()
                .find(|n| n.source == input.source && n.content_id == input.content_id)
            {
                return Ok(json!({"id":n.id,"duplicate":true}));
            }
        }
        let policy = Policy::load(&self.config_dir())?;
        let n = self.next_revision(&input.title, &input.started, &input.source);
        let mut result = None;
        if self.w.config.use_ai && self.mode != Mode::Demo {
            let generated = self.model().and_then(|m| {
                minutes::generate(
                    input.clone(),
                    n,
                    &policy,
                    &self.w.config,
                    m.as_ref().map(|v| v as &dyn Model),
                )
            });
            match generated {
                Ok(note) => result = Some(note),
                Err(e) => {
                    self.w.last_error = format!("{} 議事録はローカルで抽出しました。", e);
                    self.w.log("議事録の AI 解析", &e.to_string(), "");
                }
            }
        }
        self.checked()?;
        let note = match result {
            Some(note) => note,
            None => minutes::generate(input, n, &policy, &self.w.config, None)?,
        };
        self.save_note(note)
    }
    pub(super) fn regenerate(&mut self, id: &str) -> Result<Value> {
        let n = self
            .w
            .notes
            .iter()
            .find(|n| n.id == id)
            .context("議事録がありません。")?;
        ensure!(
            n.full_transcript,
            "全文を保持していません。元の文字起こしを再度取り込んでください。"
        );
        let input = Input {
            title: n.title.clone(),
            started: n.started.clone(),
            source: n.source.clone(),
            cues: n.cues.clone(),
            content_id: n.content_id.clone(),
        };
        self.generate(input, true)
    }
    pub(super) fn edit_note(&mut self, req: &Value) -> Result<Value> {
        let id = field(req, "id")?;
        let mut n = self
            .w
            .notes
            .iter()
            .find(|n| n.id == id)
            .context("議事録がありません。")?
            .clone();
        let text = field(req, "text")?.trim_end();
        ensure!(
            !text.trim().is_empty() && text.len() < 4_000_000,
            "Markdown の内容またはサイズを確認してください。"
        );
        n.revision = self.next_revision(&n.title, &n.started, &n.source);
        n.markdown = format!("{text}\n");
        n.edited = true;
        n.id = uid();
        n.created = now();
        self.save_note(n)
    }
    pub(super) fn export(&mut self, id: &str) -> Result<Value> {
        let n = self
            .w
            .notes
            .iter()
            .find(|n| n.id == id)
            .context("議事録がありません。")?;
        let filename = minutes::filename(n);
        if self.mode != Mode::Desktop {
            return Ok(json!({"name":filename,"markdown":n.markdown}));
        }
        let Some(mut path) = self.host.choose(&format!("export:{filename}"))? else {
            return Ok(Value::Null);
        };
        path.set_extension("md");
        let mut file = fs::File::create_new(&path)
            .context("すでにあるファイルは上書きできません。別の名前を指定してください。")?;
        file.write_all(n.markdown.as_bytes())?;
        file.sync_all()?;
        Ok(json!({"saved":true}))
    }
}
