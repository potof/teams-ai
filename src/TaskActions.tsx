import { useState } from 'react'
import { Check, CheckCircle2, ChevronRight, Plus, Undo2 } from 'lucide-react'
import {
  type Candidate,
  type Source,
  type Message,
  type TaskBack,
  type TaskPrefill,
  useApp,
  due,
  messageOf,
  norm,
  sourceOf,
} from './domain'
import { Button, Blank, Tag, Warn } from './ui'
import { TaskForm } from './Forms'

export function FromMessage({ source, message, back }: { source: Source; message: Message; back: TaskBack }) {
  const { run, working, open } = useApp()
  async function begin() {
    const scroll = document.querySelector('dialog[open]')?.scrollTop
    const prefill = await run<TaskPrefill>({ op: 'task_prefill', id: source.id, expected: message })
    if (prefill) open({ kind: 'task', ...prefill, original: message, back: { ...back, scroll } })
  }
  return (
    <button className="link" disabled={working} onClick={begin}>
      <Plus size={14} />
      TODO に追加
    </button>
  )
}
export function Candidates({ group }: { group?: string }) {
  const { state, working, open, go, run, notify, today } = useApp()
  const { w } = state
  const [selected, setSelected] = useState<string[]>([])
  const [editing, setEditing] = useState<Candidate>()
  const [limit, setLimit] = useState(30)
  const all = state.candidates.filter((c) => !group || group === c.group)
  const list = all.filter((c) => !c.hidden)
  const hidden = all.filter((c) => c.hidden)
  async function visibility(c: Candidate) {
    if ((await run({ op: 'candidate', key: c.key, hidden: !c.hidden })) !== undefined) {
      setSelected((prev) => prev.filter((id) => id !== c.key))
      notify(c.hidden ? '候補を再表示しました' : '候補を非表示にしました。下の一覧から戻せます')
    }
  }
  const picked = list.filter((c) => selected.includes(c.key))
  const expired = picked.length !== selected.length
  const titles = new Set(picked.map((x) => norm(x.suggestion.title)))
  const enabled = picked.length > 0 && !expired && !working
  const choose = (key: string) =>
    setSelected((old) => (old.includes(key) ? old.filter((i) => i !== key) : [...old, key]))
  async function save() {
    if (!enabled) return
    const result = await run<{ ids: string[] }>({ op: 'task_batch', keys: selected })
    if (result) {
      go('tasks', result.ids[0])
      notify(result.ids.length + ' 件の TODO を登録しました')
    }
  }
  if (editing)
    return (
      <TaskForm
        origin={editing.origin}
        suggestion={editing.suggestion}
        linkTo={editing.duplicate ?? undefined}
        finish={(id) => {
          if (id) setSelected((keys) => keys.filter((k) => k !== editing.key))
          setEditing(undefined)
        }}
      />
    )
  if (!all.length)
    return (
      <Blank icon={<CheckCircle2 size={28} />}>
        {group && group + ' の'}未登録の候補はありません。
        <p className="faint spaced">担当者が未定の作業は、会話や議事録から個別に追加できます。</p>
      </Blank>
    )
  return (
    <>
      <p className="faint">
        {group && group + ' で'}
        {list.length
          ? '自分が担当の候補です。登録するものを選んでください。Teams への投稿はありません。'
          : '表示中の候補はありません。'}
      </p>
      {expired && (
        <Warn>
          選択中の候補に変更がありました。
          <button className="link" onClick={() => setSelected([])}>
            選択を解除して見直す
          </button>
        </Warn>
      )}
      <div className="suggestions">
        {list.slice(0, limit).map((c) => {
          const s = c.suggestion
          const checked = selected.includes(c.key)
          const conflict = !checked && titles.has(norm(s.title))
          const item = w.items.find((i) => i.id === c.origin)
          const note = w.notes.find((n) => n.id === c.origin)
          const quote = item
            ? messageOf(w, item)?.text
            : note?.cues.find((cue) => cue.time && s.evidence.includes(cue.time))?.text
          const chat = item ? sourceOf(w, item.source)?.identity.title : ''
          return (
            <div key={c.key} className={'suggestion c ' + (checked ? 'picked' : '')}>
              <label className="fill c">
                <input
                  type="checkbox"
                  aria-label={s.title}
                  checked={checked}
                  disabled={working || !!c.duplicate || conflict || (!checked && picked.length >= 50)}
                  onChange={() => choose(c.key)}
                />
                <span className="fill">
                  <span className="c wrap">
                    <Tag tone={c.meeting ? 'teal' : 'blue'}>{c.meeting ? '議事録' : '会話'}</Tag>
                    <span className="trunc">
                      {c.requester}
                      {chat && chat !== c.requester && ' ・ ' + chat}
                    </span>
                    <Tag tone={s.due && s.due.slice(0, 10) < today ? 'red' : ''}>{due(s.due)}</Tag>
                  </span>
                  <b>{s.title}</b>
                  {(quote || c.meeting) && <span className="review-text">{quote || s.evidence}</span>}
                  {(conflict || c.duplicate) && (
                    <small>{conflict ? '同名の候補を選択中です' : '同名の未完了 TODO があります'}</small>
                  )}
                </span>
              </label>
              <div className="candidate-tools">
                <button className="link" disabled={working} onClick={() => setEditing(c)}>
                  {c.duplicate ? '既存に追加' : '個別に編集'}
                  <ChevronRight size={14} />
                </button>
                <button className="link quiet" disabled={working} onClick={() => visibility(c)}>
                  非表示
                </button>
              </div>
            </div>
          )
        })}
      </div>
      {list.length > limit && (
        <button className="link extra" onClick={() => setLimit(limit + 30)}>
          さらに表示（残り {list.length - limit} 件）
        </button>
      )}
      {hidden.length > 0 && (
        <details className="hidden-candidates">
          <summary>非表示にした候補　{hidden.length} 件</summary>
          {hidden.map((c) => (
            <div className="c" key={c.key}>
              <div className="fill">
                <b>{c.suggestion.title}</b>
                <small>
                  {c.requester}　{due(c.suggestion.due)}
                </small>
              </div>
              <button className="link" disabled={working} onClick={() => visibility(c)}>
                <Undo2 size={14} />
                候補に戻す
              </button>
            </div>
          ))}
        </details>
      )}
      <div className="modalfoot batch-foot">
        <small className="fill">
          {list.length} 件中 {picked.length} 件を選択{picked.length === 50 && '（上限）'}
        </small>
        <Button onClick={() => open(null)}>キャンセル</Button>
        <Button primary disabled={!enabled} onClick={save}>
          <Check size={15} />
          選んだ {picked.length} 件を登録
        </Button>
      </div>
    </>
  )
}
