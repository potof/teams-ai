import { useEffect, useState } from 'react'
import { Check, ChevronRight, Clock3, Copy, Plus, Save, ShieldCheck, X } from 'lucide-react'
import {
  type Ticket,
  type Task,
  type Message,
  type TaskBack,
  type TaskPrefill,
  dayChoices,
  type Item,
  type Suggestion,
  type Note,
  type ImportInfo,
  dateTime,
  due,
  now,
  jst,
  mine,
  operation,
  sourceOf,
  useApp,
} from './domain'
import { Button, Field, IconBtn, Msg, Tag, Toggle, Warn } from './ui'

export function TaskForm({
  task,
  origin = '',
  suggestion: s,
  raw,
  original,
  back,
  day: initialDay,
  group: initialGroup,
  linkTo,
  finish,
}: {
  raw?: TaskPrefill['raw']
  original?: Message
  back?: TaskBack
  day?: string
  group?: string
  linkTo?: string
  finish?: (id?: string) => void
  task?: Task
  origin?: string
  suggestion?: Suggestion
}) {
  const { state, working, groups, open, go, run, today, notify } = useApp()
  const [review, setReview] = useState(false)
  const hasSource = !!(origin || raw)
  const cancel = () => (finish ? finish() : open(back ?? null))
  const w = state.w
  const it = w.items.find((x) => x.id === origin)
  const note = w.notes.find((x) => x.id === origin)
  const source = sourceOf(w, raw?.id || it?.source || note?.source || '')
  const [title, setTitle] = useState(task?.title ?? s?.title ?? it?.title ?? '')
  const [date, time] = (task?.due || s?.due || initialDay || '').split('T')
  const [day, setDay] = useState(date)
  const [hour, setHour] = useState(time || '')
  const [group, setGroup] = useState(task?.group ?? source?.group ?? initialGroup ?? '')
  const [memo, setMemo] = useState(task?.memo ?? (note && s ? '出典　' + note.title + '　' + s.evidence : ''))
  const [requester, setRequester] = useState(
    task?.requester ?? original?.author ?? it?.author ?? note?.title ?? '',
  )
  const [steps, setSteps] = useState(task?.steps ?? [])
  const [duplicate, setDuplicate] = useState('')
  const [link, setLink] = useState(linkTo || '')
  async function save(force = false) {
    const result = await run<{ id?: string; duplicate?: string }>({
      op: 'task',
      action: link ? 'link' : task ? 'update' : 'create',
      id: link || task?.id || '',
      title,
      due: day + (day && hour ? 'T' + hour : ''),
      group,
      requester,
      memo,
      steps,
      origin,
      raw,
      review,
      suggestion: origin && (!raw || it?.suggestions.length) ? s : undefined,
      allow_duplicate: force,
    })
    if (result?.duplicate) setDuplicate(result.duplicate)
    if (result?.id) {
      if (finish) finish(result.id)
      else if (back?.kind === 'notice') open(back)
      else go('tasks', result.id, task?.done ? 2 : 0)
      notify(link ? '参照元を追加しました' : task ? 'TODO を保存しました' : 'TODO を登録しました')
    }
  }
  return (
    <form
      className="task-form"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      {original ? (
        <div className="source-ref raw-ref">
          <b>
            {original.author}　{dateTime(original.time)}
          </b>
          <p>{original.text}</p>
        </div>
      ) : (
        origin && (
          <div className="source-ref">
            <b>{it ? '会話' : '議事録'}</b>　{it?.title || note?.title}
            <small>{s && note ? s.evidence : ''}</small>
          </div>
        )
      )}
      {hasSource && w.tasks.some((t) => !t.done) && (
        <Field label="登録方法">
          <select value={link} onChange={(e) => setLink(e.target.value)}>
            <option value="">新しい TODO を登録</option>
            {w.tasks
              .filter((t) => !t.done)
              .map((t) => (
                <option value={t.id} key={t.id}>
                  既存に追加　{t.title}
                </option>
              ))}
          </select>
        </Field>
      )}
      {link ? (
        <p>既存の TODO にこの参照元を追加します。件名や期限はそのまま残ります。</p>
      ) : (
        <>
          {s && s.owner && !mine(w.config, s.owner) && (
            <Warn>元の担当は「{s.owner}」です。自分の TODO として登録します。</Warn>
          )}
          <Field label="作業名">
            <input
              required
              autoFocus
              value={title}
              maxLength={200}
              onChange={(e) => {
                setTitle(e.target.value)
                setDuplicate('')
              }}
            />
          </Field>
          <div className="formcols">
            <Field label="期限（日本時間）">
              <input
                type="date"
                value={day}
                onChange={(e) => {
                  setDay(e.target.value)
                  if (!e.target.value) setHour('')
                }}
              />
            </Field>
            <Field label="時刻">
              <input type="time" value={hour} disabled={!day} onChange={(e) => setHour(e.target.value)} />
            </Field>
          </div>
          <div className="quick-dates c wrap" aria-label="期限の候補">
            {dayChoices(today).map(([label, value]) => (
              <button
                type="button"
                key={label}
                className={'tag ' + (day === value ? 'purple' : '')}
                aria-pressed={day === value}
                onClick={() => {
                  setDay(value)
                  if (!value) setHour('')
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="formcols">
            <Field label="依頼者・会議">
              <input value={requester} maxLength={140} onChange={(e) => setRequester(e.target.value)} />
            </Field>
            <Field label="チーム">
              <input
                list="group-options"
                placeholder="未設定"
                value={group}
                maxLength={60}
                onChange={(e) => setGroup(e.target.value)}
              />
            </Field>
            <datalist id="group-options">
              {groups.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </div>
          <Field label="メモ">
            <textarea rows={2} maxLength={4000} value={memo} onChange={(e) => setMemo(e.target.value)} />
          </Field>
          {steps.map((step, i) => (
            <div key={i} className="c formstep">
              <input
                aria-label={'サブタスク ' + (i + 1)}
                placeholder="サブタスク"
                value={step.title}
                maxLength={200}
                onChange={(e) =>
                  setSteps(steps.map((s, n) => (n === i ? { ...s, title: e.target.value } : s)))
                }
              />
              <IconBtn title="削除" onClick={() => setSteps(steps.filter((_, n) => n !== i))}>
                <X size={16} />
              </IconBtn>
            </div>
          ))}
          <button
            type="button"
            className="link"
            onClick={() => setSteps([...steps, { done: false, title: '' }])}
          >
            <Plus size={14} />
            サブタスクを追加
          </button>
          {duplicate && (
            <>
              <Warn>
                同名の未完了 TODO があります。{hasSource ? '既存の項目に参照元を追加できます。' : ''}
              </Warn>
              <button
                type="button"
                className="link"
                onClick={() => (hasSource ? setLink(duplicate) : go('tasks', duplicate))}
              >
                {hasSource ? '既存の TODO を選択' : '既存の TODO を開く'}
                <ChevronRight size={14} />
              </button>
            </>
          )}
        </>
      )}
      {original?.review && (
        <Toggle
          label="登録時にこの発言を確認済みにする"
          hint="Teams の既読状態と要返信は変わりません。"
          checked={review}
          set={setReview}
        />
      )}
      <div className="modalfoot">
        <Button onClick={cancel}>キャンセル</Button>
        {duplicate && !link ? (
          <Button primary disabled={working} onClick={() => save(true)}>
            別の作業として登録
          </Button>
        ) : (
          <Button primary type="submit" disabled={working || (!link && !title.trim())}>
            <Check size={15} />
            {link ? '参照元を追加' : task ? '変更を保存' : 'TODO を登録'}
          </Button>
        )}
      </div>
    </form>
  )
}
export function SnoozeForm({ item }: { item: Item }) {
  const { run, open, working } = useApp()
  const waiting = item.kind === 'waiting'
  const [when, setWhen] = useState(item.follow_up || jst(now() + 3600))
  async function set(action: 'held' | 'remind', until = 0) {
    if (
      (await run(
        { op: 'item', action, id: item.id, until, due: when },
        action === 'held' ? '保留しました' : '確認予定を保存しました',
      )) !== undefined
    )
      open(null)
  }
  return (
    <>
      <b>{item.title}</b>
      <div className="notebox">
        保留中は未対応一覧から外れ、指定した時刻に再表示されます。自動送信はありません。
      </div>
      <button className="choice" onClick={() => set('held', now() + 3600)}>
        <Clock3 size={17} />
        1時間後まで保留
      </button>
      <button
        className="choice"
        onClick={() => set('held', Date.parse(jst(now() + 86400).slice(0, 10) + 'T09:00:00+09:00') / 1000)}
      >
        <Clock3 size={17} />
        明日の朝9時まで保留
      </button>
      <button className="choice" onClick={() => set('held')}>
        期限を決めずに保留
      </button>
      <div className="spacer" />
      <Field label="日時を指定（日本時間）">
        <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
      </Field>
      <div className="modalfoot">
        {waiting && (
          <Button disabled={working} onClick={() => set('remind')}>
            確認予定だけを保存
          </Button>
        )}
        <Button
          primary
          disabled={working || !when}
          onClick={() => set('held', Math.floor(Date.parse(when + ':00+09:00') / 1000))}
        >
          指定日時まで保留
        </Button>
      </div>
    </>
  )
}

export function ImportForm({ info }: { info: ImportInfo }) {
  const { state, run, go, notify, working } = useApp()
  const [title, setTitle] = useState(info.title)
  const [date, setDate] = useState(info.started)
  const [source, setSource] = useState('')
  const [force, setForce] = useState(false)
  const cfg = state.w.config
  async function submit() {
    const res = await run<{ id: string; duplicate: boolean; via: string }>({
      op: 'import',
      title,
      started: date,
      source,
      force,
    })
    if (res) {
      go('notes', res.id)
      notify(
        res.duplicate
          ? '取り込み済みの議事録を開きました'
          : res.via === 'local' && cfg.use_ai
            ? 'AI 解析に失敗したためローカルで抽出しました'
            : 'Markdown の議事録を保存しました',
      )
    }
  }
  return (
    <>
      <div className="source-ref">
        <b>{info.filename}</b>　発言 {info.count} 件
      </div>
      <Field label="会議名">
        <input autoFocus required maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field
        label="開催日時（日本時間）"
        hint="不明な場合は空欄のまま保存できます。相対的な期限の判断に使います。"
      >
        <input type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label="関連する会議チャット">
        <select value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">指定しない</option>
          {state.w.sources
            .filter((s) => s.meeting)
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.identity.title}
              </option>
            ))}
        </select>
      </Field>
      <details>
        <summary>先頭の発言を確認</summary>
        {info.preview.map((p, i) => (
          <div key={i} className="quote">
            <small>
              {p.time}　{p.speaker}
            </small>
            <p>{p.text}</p>
          </div>
        ))}
      </details>
      <Toggle label="取り込み済みでも新しい版を作る" checked={force} set={setForce} />
      <div className="notebox">
        {cfg.use_ai
          ? '設定した社内 AI に文字起こしを送って整理します。'
          : '端末内のルールで発言を抜粋します。'}
        {state.demo || state.lab ? '試験用の一時フォルダーに保存します。' : '平文の Markdown を保存します。'}
        <small className="block">{state.demo || state.lab ? '' : cfg.output_dir}</small>
      </div>
      <div className="modalfoot">
        <Button primary disabled={!title.trim() || working} onClick={submit}>
          <Save size={15} />
          {working ? '作成中…' : '議事録を作成して保存'}
        </Button>
      </div>
    </>
  )
}
export function EditNote({ note }: { note: Note }) {
  const { run, go, working } = useApp()
  const [text, setText] = useState(note.markdown)
  return (
    <>
      <p className="faint">元の Markdown は残し、編集した内容を新しい版として保存します。</p>
      <Field label="Markdown">
        <textarea rows={17} className="code" value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <div className="modalfoot">
        <Button
          primary
          disabled={working || !text.trim() || text === note.markdown}
          onClick={async () => {
            const res = await run<{ id: string }>({ op: 'edit_note', id: note.id, text })
            if (res) go('notes', res.id)
          }}
        >
          新しい版を保存
        </Button>
      </div>
    </>
  )
}
export function ShareForm({ note: n }: { note: Note }) {
  const { state, working, prepare, notify } = useApp()
  const sources = state.w.sources.filter(
    (s) => s.enabled && s.meeting && !s.identity.channel && (!n.source || n.source === s.id),
  )
  const [source, setSource] = useState(n.source)
  const [text, setText] = useState(
    n.edited
      ? n.markdown
      : [
          n.title + '（' + dateTime(n.started) + '）の共有です。',
          n.decisions.length && '■ 決定事項',
          ...n.decisions.map((p) => '・' + p.text),
          n.actions.length && '■ 次の作業',
          ...n.actions.map((a) => '・' + a.title + '（' + a.owner + '、' + due(a.due) + '）'),
          n.open.length && '■ 次回の確認',
          ...n.open.map((p) => '・' + p.text),
        ]
          .filter(Boolean)
          .join('\n'),
  )
  return (
    <>
      <Field label="宛先の会議チャット">
        <select value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">選択してください</option>
          {sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.identity.title}　{s.identity.tenant}
            </option>
          ))}
        </select>
      </Field>
      {!sources.length && <Warn>登録済みの会議チャットがありません。本文をコピーすることもできます。</Warn>}
      <Field label="共有する本文" hint={text.length + ' / 4000 文字'}>
        <textarea rows={11} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      {!state.w.config.allow_posting && (
        <Warn>投稿はオフです。設定で承認付きの投稿を有効にしてください。</Warn>
      )}
      <div className="modalfoot">
        <Button
          onClick={() =>
            navigator.clipboard
              .writeText(text)
              .then(() => notify('コピーしました'))
              .catch(() => notify('本文を選択してコピーしてください'))
          }
        >
          <Copy size={15} />
          コピー
        </Button>
        <Button
          primary
          disabled={
            working ||
            !state.w.config.allow_posting ||
            !sources.some((s) => s.id === source) ||
            !text.trim() ||
            text.length > 4000
          }
          onClick={() => prepare({ mode: 'share', text, source, id: n.id })}
        >
          送信内容を確認
        </Button>
      </div>
    </>
  )
}
export function Approval({ ticket: t }: { ticket: Ticket }) {
  const { state, working, run, open, notify } = useApp()
  const [ts, set] = useState(now)
  const [used, setUsed] = useState(false)
  useEffect(() => {
    const timer = window.setInterval(() => set(now()), 500)
    return () => window.clearInterval(timer)
  }, [])
  const seconds = Math.max(0, t.expires - ts)
  async function confirm() {
    setUsed(true)
    const result = await run<{ state: string; reason: string }>({
      op: 'confirm',
      nonce: t.nonce,
      approved: true,
    })
    if (result) {
      if (result.state === 'confirmed') {
        open(null)
        notify(result.reason)
      } else {
        open({ kind: 'history' })
        notify(result.reason)
      }
    }
  }
  return (
    <>
      <div className="props compact">
        <span className="prop">送信アカウント</span>
        <b>{t.identity.account}</b>
        <span className="prop">組織</span>
        <b>{t.identity.tenant || '画面に表示なし'}</b>
        <span className="prop">宛先</span>
        <b>
          {t.identity.title}　<Tag tone="purple">{t.identity.channel ? 'スレッドへの返信' : 'チャット'}</Tag>
        </b>
      </div>
      <p className="faint">
        {t.mode === 'like'
          ? 'リアクションする投稿'
          : t.identity.channel
            ? '返信先の投稿'
            : '宛先の確認に使った発言'}
      </p>
      <Msg m={t.target} focus />
      <b>{t.mode === 'like' ? 'リアクション' : '送信する本文'}</b>
      <div className="notebox exact">
        {t.mode === 'like' ? '👍 ' : ''}
        {t.text}
      </div>
      {state.demo || state.lab ? (
        <Warn>試験用です。実際の Teams には送信されません。</Warn>
      ) : (
        <Warn>承認すると表示した宛先で今すぐ実行します。実行後はこのアプリから取り消せません。</Warn>
      )}
      <div className="modalfoot">
        <Button
          disabled={working}
          onClick={async () => {
            await run({ op: 'discard' })
            open(null)
          }}
        >
          キャンセル
        </Button>
        <Button primary disabled={!seconds || used || working} onClick={confirm}>
          <ShieldCheck size={16} />
          {!seconds
            ? '承認期限切れ'
            : working
              ? '反映を確認中…'
              : used
                ? '再確認が必要'
                : '承認して' + operation(t.mode) + '（' + seconds + '秒）'}
        </Button>
      </div>
    </>
  )
}
