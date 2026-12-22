import { useEffect, useState } from 'react'
import { CalendarDays, ChevronRight, FolderOpen, RefreshCw, Sparkles, Upload } from 'lucide-react'
import { dateTime, request, useApp, via, type Note } from './domain'
import { Button, IconBtn, Tag, Warn } from './ui'

interface Meeting {
  id: string
  title: string
  started: string
  kind: 'note' | 'file' | 'chat'
  filename?: string
  note?: Note
}

export function MeetingList() {
  const { state, open, importFile, working, run, go, notify } = useApp()
  const { w, demo } = state
  const [files, setFiles] = useState<Meeting[]>([])
  const [error, setError] = useState('')
  const [key, refresh] = useState(0)
  useEffect(() => {
    let active = true
    setFiles([])
    setError('')
    if (w.config.watch_dir && !demo) {
      request<Meeting[]>({ op: 'meeting_files' })
        .then((list) => {
          if (active) setFiles(list.map((f) => ({ ...f, kind: 'file' })))
        })
        .catch((e) => {
          if (active) setError(String(e))
        })
    }
    return () => {
      active = false
    }
  }, [w.config.watch_dir, w.notes.length, key, demo])
  const rows: Meeting[] = [...files]
  const done = new Set<string>()
  for (const n of w.notes) {
    const k = JSON.stringify([n.source, n.title, n.started])
    if (done.has(k)) continue
    done.add(k)
    rows.push({ kind: 'note', id: n.id, title: n.title, started: n.started, note: n })
  }
  for (const s of w.sources.filter((s) => s.meeting && !s.identity.channel)) {
    const dates = [...new Set([...s.occurrences, s.last_recap].filter(Boolean))]
    for (const started of dates) {
      if (!w.notes.some((n) => n.source === s.id && n.started === started))
        rows.push({ id: s.id, title: s.identity.title, started, kind: 'chat' })
    }
    // A recurring chat may also have a newer recap whose date has not been seen yet.
    if (!demo && s.identity.key && s.identity.account)
      rows.push({ kind: 'chat', id: s.id, title: s.identity.title, started: '' })
  }
  rows.sort((a, b) => b.started.localeCompare(a.started))
  function create(row: Meeting) {
    if (!w.config.use_ai) {
      open({ kind: 'settings', tab: 2 })
      return
    }
    const chat = row.kind === 'chat' || (row.kind === 'note' && !row.note?.full_transcript)
    const kind = chat ? 'chat' : row.kind
    const id = chat && row.note ? row.note.source : row.id
    open({
      kind: 'confirm',
      title: 'AI で議事録を作成',
      body:
        row.title +
        '　' +
        (row.started ? dateTime(row.started, true) : '開催日時未確認') +
        '。' +
        (chat ? 'Teams のまとめから文字起こしを取得します。会話が既読になる場合があります。' : '') +
        '文字起こしを設定済みの社内 AI に送り、要約・決定事項・作業を Markdown で保存します。',
      action: '要約して保存',
      run: async () => {
        const result = await run<{ id: string }>({ op: 'summarize', kind, id, started: row.started })
        if (result) {
          go('notes', result.id)
          notify('社内 AI の議事録を Markdown で保存しました')
        }
      },
    })
  }
  return (
    <section className="meeting-list">
      <div className="between c">
        <h2>過去の会議</h2>
        <div className="c">
          <IconBtn title="一覧を更新" onClick={() => refresh(key + 1)}>
            <RefreshCw size={16} />
          </IconBtn>
          <Button onClick={importFile}>
            <Upload size={15} />
            文字起こし
          </Button>
        </div>
      </div>
      <p>
        登録した会議の開催回・文字起こし・保存済み議事録を表示します。日時が不明な回は Teams
        の「まとめ」で選択してください。
      </p>
      {!demo && (
        <div className="meeting-options c wrap">
          <button className="link c" onClick={() => open({ kind: 'settings', tab: 3 })}>
            <FolderOpen size={15} />
            取り込みフォルダー
          </button>
          <button className="link c" onClick={() => open({ kind: 'settings', tab: 2 })}>
            <Sparkles size={15} />
            {w.config.use_ai ? '社内 AI 設定' : '社内 AI を設定'}
          </button>
        </div>
      )}
      {error && <Warn>{error}</Warn>}
      {!rows.length && (
        <div className="desk-info">
          右の Teams
          で会議チャットを開き、「表示中の会話を登録」で「会議チャットとして登録」を選択してください。VTT・DOCX
          のフォルダーからも取り込めます。
        </div>
      )}
      {rows.map((r, i) => {
        const n = r.note
        const available =
          !n ||
          n.full_transcript ||
          (n.started && w.sources.some((s) => s.id === n.source && s.meeting && s.identity.key))
        const unscheduled = !r.started && r.kind === 'chat'
        return (
          <div key={r.kind + r.id + r.started} className="meeting-entry">
            {unscheduled && (i === 0 || rows[i - 1].kind !== 'chat' || rows[i - 1].started) && (
              <h3>会議チャットから取得</h3>
            )}
            <article>
              <div className="c between">
                <time className="c">
                  <CalendarDays size={15} />
                  {unscheduled ? 'Teams で選択中の開催回' : dateTime(r.started, true)}
                </time>
                <Tag tone={n ? 'teal' : 'orange'}>
                  {n ? via(n.via) + ' ・ 第' + n.revision + '版' : r.filename ? 'ファイル' : 'Teams'}
                </Tag>
              </div>
              <h3>{r.title}</h3>
              {r.filename && <small>{r.filename}</small>}
              {n && <p>{n.summary}</p>}
              <div className="c between wrap">
                {available ? (
                  <Button
                    primary={!n}
                    title={demo ? 'サンプルでは AI に送信しません' : undefined}
                    disabled={demo || working}
                    onClick={() => create(r)}
                  >
                    <Sparkles size={15} />
                    {n ? 'AI で再作成' : 'AI で議事録を作成'}
                  </Button>
                ) : (
                  <Button onClick={importFile}>元の文字起こしを選択</Button>
                )}
                {n && (
                  <button className="link c" onClick={() => go('notes', n.id)}>
                    議事録を開く
                    <ChevronRight size={16} />
                  </button>
                )}
              </div>
            </article>
          </div>
        )
      })}
    </section>
  )
}
