use crate::model::{clean, Cue};
use anyhow::{bail, ensure, Context, Result};
use quick_xml::{events::Event, Reader};
use regex::Regex;
use std::{
    io::{Cursor, Read},
    sync::LazyLock,
};

pub const MAX_FILE: usize = 16 * 1024 * 1024;
const MAX_DOC_XML: u64 = 32 * 1024 * 1024;
static STAMP: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^\s*((?:\d+:)?[0-5]?\d:[0-5]\d)(?:[.,]\d+)?\s+-->\s+((?:\d+:)?[0-5]?\d:[0-5]\d)")
        .unwrap()
});
static VOICE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)<v(?:\.[^ >]*)?\s+([^>]+)>").unwrap());
static TAG: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)</?(?:v|c|i|u|b|lang|ruby|rt)(?:[. ][^>]*)?>|<\d+:\d+[:.\d]*>").unwrap()
});
static DOC_LINE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(.{1,100}?)\s+[\(\[]?((?:\d+:)?[0-5]?\d:[0-5]\d)[\)\]]?\s*(.*)$").unwrap()
});
static SPEAKER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^([^:：]{1,60})[:：]\s*(.+)$").unwrap());
fn tidy(s: &str) -> String {
    quick_xml::escape::unescape(s)
        .map(|s| s.into_owned())
        .unwrap_or_else(|_| s.to_owned())
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}
fn stamp(s: &str) -> String {
    let parts = s
        .split(':')
        .filter_map(|x| x.parse::<u32>().ok())
        .collect::<Vec<_>>();
    match parts.as_slice() {
        [h, m, s] => format!("{h:02}:{m:02}:{s:02}"),
        [m, s] => format!("00:{m:02}:{s:02}"),
        _ => "時刻不明".into(),
    }
}
fn vtt(s: &str) -> Result<Vec<Cue>> {
    let s = s.replace("\r\n", "\n").replace('\r', "\n");
    let mut lines = s.lines().peekable();
    let mut out = Vec::new();
    while let Some(line) = lines.next() {
        let Some(st) = STAMP.captures(line) else {
            continue;
        };
        let t = stamp(&st[1]);
        let mut body = String::new();
        while let Some(n) = lines.peek() {
            if n.trim().is_empty() || n.contains("-->") {
                break;
            }
            let next = lines.next().unwrap();
            // A few exporters omit the blank line before the next cue.
            if next.trim().parse::<u32>().is_ok() && lines.peek().is_some_and(|s| s.contains("-->"))
            {
                break;
            }
            body.push_str(next);
            body.push(' ');
        }
        let mut speaker = String::new();
        let mut offset = 0;
        let mut emit = |speaker: &str, raw: &str| {
            let text = tidy(&TAG.replace_all(raw, ""));
            if text.is_empty() {
                return;
            }
            let (name, text) = if speaker.is_empty() {
                SPEAKER
                    .captures(&text)
                    .map(|c| (c[1].trim().to_owned(), c[2].to_owned()))
                    .unwrap_or((String::new(), text))
            } else {
                (tidy(speaker), text)
            };
            out.push(Cue {
                time: t.clone(),
                speaker: clean(&name, 100),
                text,
            });
        };
        for voice in VOICE.captures_iter(&body) {
            let m = voice.get(0).unwrap();
            emit(&speaker, &body[offset..m.start()]);
            speaker = voice[1].to_string();
            offset = m.end();
        }
        emit(&speaker, &body[offset..]);
    }
    ensure!(
        !out.is_empty(),
        "文字起こしに有効な時刻・発言がありません。"
    );
    Ok(out)
}
fn docx(bytes: &[u8]) -> Result<String> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).context("DOCX を開けません。")?;
    ensure!(zip.len() < 4000, "DOCX の項目が多すぎます。");
    let file = zip
        .by_name("word/document.xml")
        .context("DOCX の本文がありません。")?;
    ensure!(file.size() <= MAX_DOC_XML, "DOCX が大きすぎます。");
    let mut data = Vec::new();
    file.take(MAX_DOC_XML + 1).read_to_end(&mut data)?;
    ensure!(
        data.len() <= MAX_DOC_XML as usize,
        "DOCX の本文が大きすぎます。"
    );
    let mut reader = Reader::from_reader(data.as_slice());
    let mut text = String::new();
    let mut inside = false;
    loop {
        match reader
            .read_event()
            .context("DOCX の XML を解析できません。")?
        {
            Event::Eof => break,
            Event::DocType(_) => bail!("この DOCX の形式は対象外です。"),
            Event::Start(node) if node.local_name().as_ref() == b"t" => inside = true,
            Event::End(node) if node.local_name().as_ref() == b"t" => inside = false,
            Event::End(node) if node.local_name().as_ref() == b"p" => text.push('\n'),
            Event::Empty(node) if node.local_name().as_ref() == b"br" => text.push('\n'),
            Event::Empty(node) if node.local_name().as_ref() == b"tab" => text.push(' '),
            Event::Text(t) if inside => text.push_str(&t.decode()?),
            Event::CData(t) if inside => text.push_str(&t.decode()?),
            Event::GeneralRef(t) if inside => text.push_str(&tidy(&format!("&{};", t.decode()?))),
            _ => {}
        }
    }
    Ok(text)
}
fn paragraphs(s: &str) -> Vec<Cue> {
    let mut out = vec![];
    let mut active = Cue::default();
    for l in s.lines().map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(c) = DOC_LINE.captures(l) {
            if !active.text.trim().is_empty() {
                out.push(active);
            }
            active = Cue {
                time: stamp(&c[2]),
                speaker: clean(&c[1], 100),
                text: c[3].trim().into(),
            };
        } else if !active.time.is_empty() {
            if !active.text.is_empty() {
                active.text.push(' ');
            }
            active.text.push_str(l);
        } else if let Some(c) = SPEAKER.captures(l) {
            out.push(Cue {
                time: "時刻不明".into(),
                speaker: clean(&c[1], 100),
                text: c[2].trim().into(),
            })
        }
    }
    if !active.text.trim().is_empty() {
        out.push(active);
    }
    if out.is_empty() {
        return s
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| Cue {
                time: "時刻不明".into(),
                speaker: String::new(),
                text: s.into(),
            })
            .collect();
    }
    out
}

pub fn parse(ext: &str, bytes: &[u8]) -> Result<Vec<Cue>> {
    ensure!(
        bytes.len() <= MAX_FILE && !bytes.is_empty(),
        "ファイルは空でない 16 MB 以下の形式にしてください。"
    );
    let raw = match ext.trim_start_matches('.').to_ascii_lowercase().as_str() {
        "vtt" | "txt" => {
            let s = std::str::from_utf8(bytes)
                .context("UTF-8 の文字起こしを選択してください。")?
                .trim_start_matches('\u{feff}');
            if ext.eq_ignore_ascii_case("vtt") || s.starts_with("WEBVTT") || s.contains("-->") {
                vtt(s)?
            } else {
                paragraphs(s)
            }
        }
        "docx" => paragraphs(&docx(bytes)?),
        _ => bail!("VTT、DOCX または TXT ファイルを選択してください。"),
    };
    ensure!(!raw.is_empty(), "文字起こしが空です。");
    ensure!(
        raw.len() <= 30000 && raw.iter().map(|x| x.text.len()).sum::<usize>() <= 4_000_000,
        "長すぎる文字起こしは分割して読み込んでください。"
    );
    let mut cues = Vec::with_capacity(raw.len());
    for cue in raw {
        let mut chars = cue
            .text
            .chars()
            .filter(|c| !c.is_control() || c.is_whitespace());
        loop {
            let s: String = chars.by_ref().take(1500).collect();
            if s.is_empty() {
                break;
            }
            if !s.trim().is_empty() {
                cues.push(Cue {
                    time: cue.time.clone(),
                    speaker: cue.speaker.clone(),
                    text: s.trim().into(),
                });
            }
        }
    }
    ensure!(!cues.is_empty(), "発言が見つかりませんでした。");
    Ok(cues)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn vtt_has_multiple_speakers_and_escaped_text() {
        let cues=parse("vtt","\u{feff}WEBVTT\r\n\r\nid-1\r\n00:00:04.100 --> 00:00:12.123 align:start\r\n<v 鈴木 遥>方法A &amp; <b>B</b></v>\n<v 田中>確認します。</v>\n\n00:30.000 --> 00:32.000\n次です\n".as_bytes()).unwrap();
        assert_eq!(cues.len(), 3);
        assert_eq!(cues[0].speaker, "鈴木 遥");
        assert_eq!(cues[0].text, "方法A & B");
        assert_eq!(cues[2].time, "00:00:30");
        assert!(parse("vtt", b"WEBVTT").is_err());
        assert!(parse("docx", b"bad").is_err());
    }
    #[test]
    fn parse_word_runs() {
        use std::io::Write;
        let mut f = zip::ZipWriter::new(Cursor::new(vec![]));
        f.start_file(
            "word/document.xml",
            zip::write::SimpleFileOptions::default(),
        )
        .unwrap();
        f.write_all(r#"<w:document xmlns:w="https://example.org"><w:p><w:r><w:t>鈴木</w:t></w:r><w:r><w:t> 遥    1:03</w:t><w:br/><w:t>仕様 &amp; 改訂</w:t></w:r></w:p></w:document>"#.as_bytes()).unwrap();
        let blob = f.finish().unwrap().into_inner();
        let cues = parse("docx", &blob).unwrap();
        assert_eq!(cues[0].time, "00:01:03");
        assert_eq!(cues[0].speaker, "鈴木 遥");
        assert_eq!(cues[0].text, "仕様 & 改訂");
    }
}
