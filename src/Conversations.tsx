import { useState, useEffect, useMemo, useRef } from 'react'
import { ArrowLeft, ArrowRight, FileText, MessagesSquare, Plus, RefreshCw, Trash2 } from 'lucide-react'
import {
  type Inspection,
  type Workspace,
  type Source,
  useApp,
  sourceOf,
  sourceIssue,
  coverage,
  stamp,
  norm,
  dateTime,
} from './domain'
import { FromMessage } from './TaskActions'
import { Button, Field, Msg, Tag, Toggle, Warn, Blank } from './ui'
export function Inspect({ info }: { info: Inspection }) {
  const { state, run, go, notify, teams, working } = useApp()
  const s = sourceOf(state.w, info.id || '')
  const [enabled, setEnabled] = useState(info.verified && (s?.enabled ?? true))
  const [meeting, setMeeting] = useState(s?.meeting ?? false)
  const [group, setGroup] = useState(s?.group || '')
  const a = info.identity
  return (
    <>
      <div className="props compact">
        <span className="prop">表示中の会話</span>
        <b>{a.title}</b>
        <span className="prop">アカウント</span>
        <b>{a.account || '特定できません'}</b>
        <span className="prop">組織</span>
        <b>{a.tenant || '表示なし'}</b>
        <span className="prop">表示範囲</span>
        <span>
          {info.count} 件　{info.partial ? '一部取得' : ''}
        </span>
      </div>
      {state.w.config.organization && !a.tenant.includes(state.w.config.organization) && (
        <Warn>設定した所属組織と画面の表示に違いがあります。アカウントを確認してください。</Warn>
      )}
      <Field label="チーム（任意）">
        <input
          value={group}
          maxLength={60}
          placeholder="例　開発チーム"
          onChange={(e) => setGroup(e.target.value)}
        />
      </Field>
      {info.verified ? (
        <>
          <Toggle
            label="同期時にこの会話を確認"
            checked={enabled}
            set={setEnabled}
            hint="開封確認や既読に影響する場合があります。"
          />
          <Toggle
            label="会議チャットとして登録"
            disabled={a.channel}
            checked={meeting}
            set={setMeeting}
            hint="文字起こしの取得や議事録の共有先に使います。"
          />
        </>
      ) : (
        <Warn>
          アカウントか会話の識別情報が不足しています。現在の表示内容だけを取り込めます。定期確認や投稿はできません。
        </Warn>
      )}
      {state.w.config.use_ai && (
        <div className="notebox">取得した発言の解析に設定済みの社内 AI を使用します。</div>
      )}
      <div className="modalfoot">
        <Button disabled={working} onClick={() => teams()}>
          Teams に戻る
        </Button>
        <Button
          primary
          disabled={working}
          onClick={async () => {
            const res = await run<{ id: string; count: number }>({
              op: 'register',
              identity: a,
              enabled,
              group,
              meeting,
              once: !info.verified,
            })
            if (res) {
              go('inbox')
              notify('会話を取り込みました。新規・更新 ' + res.count + ' 件')
            }
          }}
        >
          {s ? '登録内容を更新' : enabled ? '登録して取り込む' : '今回だけ取り込む'}
        </Button>
      </div>
    </>
  )
}
function SourceForm({ s }: { s: Source }) {
  const { state, working, teams, sync, open, run } = useApp()
  const [group, change] = useState(s.group)
  const [meeting, setMeeting] = useState(s.meeting)
  const action = (action: string, x = {}) =>
    run({ op: 'source', action, id: s.id, ...x }, '会話の設定を変更しました')
  const hint = s.identity
  return (
    <>
      <div className="props compact">
        <span className="prop">アカウント</span>
        <b>{hint.account || '未確認'}</b>
        <span className="prop">組織</span>
        <span>{hint.tenant || '表示なし'}</span>
        <span className="prop">最終取得成功</span>
        <span>
          {stamp(s.last_success)}　{coverage[s.coverage]}
        </span>
        <span className="prop">前回の取得範囲</span>
        <span>
          {s.range_start && s.range_end
            ? dateTime(s.range_start) + ' 〜 ' + dateTime(s.range_end)
            : '日時を特定できません'}
        </span>
        <span className="prop">保持中の原文</span>
        <span>
          {s.messages.length} 件　前回の新規・更新 {s.count} 件
        </span>
      </div>
      {s.reason && <div className="notebox">{s.reason}</div>}
      {s.coverage === 'gap' && (
        <Button
          onClick={() =>
            open({
              kind: 'confirm',
              title: '取得位置の基準を更新',
              body: '未取得区間を Teams で確認した場合のみ更新してください。次の同期から新しい確認位置を使います。',
              action: '基準を更新',
              run: async () => {
                if ((await action('baseline')) !== undefined) open({ kind: 'sources', id: s.id })
              },
            })
          }
        >
          取得位置を更新
        </Button>
      )}
      <div className="c wrap extra">
        <Button onClick={() => open({ kind: 'messages', source: s.id })}>原文一覧</Button>
        {!state.demo && (
          <>
            <Button onClick={() => teams(s.id)}>Teams で開く</Button>
            <Button disabled={!s.enabled || working} onClick={() => sync(s.id)}>
              <RefreshCw size={14} />
              同期
            </Button>
            <Button
              disabled={!s.messages.length || working}
              onClick={() => run({ op: 'analyze', id: s.id }, '取得済みの発言を再解析しました')}
            >
              再解析
            </Button>
          </>
        )}
      </div>
      <Toggle
        label="同期時の確認対象"
        checked={s.enabled}
        disabled={!hint.account || !hint.key}
        set={(enabled) => action('enable', { enabled })}
      />
      <Toggle label="会議チャット" checked={meeting} disabled={hint.channel} set={setMeeting} />
      <Field label="チーム（任意）">
        <input maxLength={60} value={group} onChange={(e) => change(e.target.value)} />
      </Field>
      {(s.meeting !== meeting || group !== s.group) && (
        <Button primary onClick={() => action('update', { group, meeting })}>
          変更を保存
        </Button>
      )}
      {s.meeting && !state.demo && (
        <div className="notebox">
          <b>会議の文字起こし</b>
          <p>{s.recap_status || '未取得'}</p>
          <Button disabled={working || !s.enabled} onClick={() => sync(s.id, true)}>
            まとめから今すぐ取得
          </Button>
        </div>
      )}
      <div className="modalfoot">
        <Button
          className="danger"
          onClick={() =>
            open({
              kind: 'confirm',
              title: '会話を解除',
              body:
                '「' +
                hint.title +
                '」のアプリ内の原文と解析結果を削除します。TODO と議事録、Teams の会話は残ります。',
              action: '解除して削除',
              run: async () => {
                if ((await action('forget')) !== undefined) open({ kind: 'sources' })
              },
            })
          }
        >
          <Trash2 size={15} />
          会話を解除
        </Button>
      </div>
    </>
  )
}
export function Sources({ id }: { id?: string }) {
  const { state, teams, working, sync, open } = useApp()
  const [target, set] = useState(id || '')
  const source = sourceOf(state.w, target)
  if (source)
    return (
      <>
        <button className="link quiet" onClick={() => set('')}>
          <ArrowLeft size={15} />
          一覧へ
        </button>
        <h3 className="extra">{source.identity.title}</h3>
        <SourceForm key={source.id} s={source} />
      </>
    )
  return (
    <>
      <div className="c between wrap">
        <p>{state.w.sources.filter((s) => s.enabled).length} 件が同期の対象です</p>
        <div className="c">
          <Button disabled={working} onClick={() => sync()}>
            <RefreshCw size={15} />
            今すぐ同期
          </Button>
          {!state.demo && (
            <Button primary onClick={() => (state.w.config.user ? teams() : open({ kind: 'settings' }))}>
              <Plus size={15} />
              {state.w.config.user ? '会話を登録' : '本人情報を設定'}
            </Button>
          )}
        </div>
      </div>
      <div className="notebox">
        初回は表示中の発言から取得します。前回の取得位置に戻れない場合は「未取得区間あり」と表示します。会話を開くと既読に影響する場合があります。
      </div>
      {state.w.sources.map((s) => (
        <button className="choice" key={s.id} onClick={() => set(s.id)}>
          {s.meeting ? <FileText size={18} /> : <MessagesSquare size={18} />}
          <span className="fill">
            <b>{s.identity.title}</b>
            <small>
              {s.group && s.group + '　'}最終確認 {stamp(s.last_success)}　保持中 {s.messages.length} 件
            </small>
          </span>
          <Tag tone={!s.enabled ? '' : sourceIssue(s) ? 'orange' : 'teal'}>
            {s.enabled ? coverage[s.coverage] : '同期対象外'}
          </Tag>
          <ArrowRight size={14} />
        </button>
      ))}
      {!state.w.sources.length && <Blank>Teams で会話を開き「表示中の会話を登録」を押してください。</Blank>}
    </>
  )
}

export function Messages({
  source,
  message,
  initialQuery = '',
}: {
  source: string
  message?: string
  initialQuery?: string
}) {
  const { state, teams } = useApp()
  const s = sourceOf(state.w, source)
  const [query, change] = useState(initialQuery)
  useEffect(() => {
    if (message) document.querySelector('#modalbody .msg.last')?.scrollIntoView({ block: 'center' })
  }, [message])
  if (!s) return <Blank>会話は解除済みです。</Blank>
  return (
    <>
      <div className="between c">
        <b>{s.identity.title}</b>
        {!state.demo && <Button onClick={() => teams(s.id, message)}>Teams で開く</Button>}
      </div>
      <input
        id="searchtext"
        placeholder="この会話を検索"
        value={query}
        onChange={(e) => change(e.target.value)}
      />
      {s.messages
        .filter((m) => norm(m.author + m.text).includes(norm(query)))
        .map((m) => (
          <Msg
            key={m.id}
            m={m}
            focus={m.id === message}
            actions={
              <FromMessage
                source={s}
                message={m}
                back={{ kind: 'messages', source: s.id, message: m.id, query }}
              />
            }
          />
        ))}
      {!s.messages.length && <Blank>保持中のメッセージがありません。</Blank>}
    </>
  )
}
const kinds = ['すべて', '要返信', 'TODO', '相手待ち', '議事録', '原文'] as const
type ResultKind = Exclude<(typeof kinds)[number], 'すべて'>
interface Hit {
  type: ResultKind
  id: string
  source?: string
  title: string
  info: string
  index: string
  when: number
}
function searchIndex(w: Workspace) {
  const rows: Hit[] = []
  const sources = new Map(w.sources.map((s) => [s.id, s]))
  const add = (
    type: ResultKind,
    id: string,
    when: number,
    title: string,
    info: string,
    content: string[],
    source?: string,
  ) => {
    // Field separators prevent false matches spanning two unrelated fields.
    rows.push({ type, id, when, title, info, index: [title, info, ...content].map(norm).join('\n'), source })
  }
  for (const i of w.items) {
    const s = sources.get(i.source)
    add(
      i.kind === 'waiting' ? '相手待ち' : '要返信',
      i.id,
      i.updated,
      i.title,
      [i.author, s?.identity.title, i.summary].filter(Boolean).join('　'),
      [i.draft, i.tag, s?.group || ''],
    )
  }
  for (const t of w.tasks)
    add(
      'TODO',
      t.id,
      t.updated,
      t.title,
      [t.done ? '完了' : '進行中', t.group, t.requester, t.due && dateTime(t.due), t.memo]
        .filter(Boolean)
        .join('　'),
      [t.due, ...t.steps.map((s) => s.title)],
    )
  for (const n of w.notes) {
    const s = sources.get(n.source)
    add(
      '議事録',
      n.id,
      n.created,
      n.title + (n.revision > 1 ? ' ・第' + n.revision + '版' : ''),
      dateTime(n.started) + '　' + (n.edited ? '手動編集' : n.summary),
      [s?.group || '', n.started, n.markdown, ...n.cues.map((c) => c.speaker + ' ' + c.text)],
    )
  }
  for (const s of w.sources)
    for (const m of s.messages) {
      add(
        '原文',
        m.id,
        m.changed || m.seen,
        m.text,
        [s.identity.title, m.author, dateTime(m.time)].join('　'),
        [s.group, m.time],
        s.id,
      )
    }
  return rows.sort((a, b) => b.when - a.when)
}
export function SearchDialog() {
  const {
    state: { w },
    go,
    open,
  } = useApp()
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<(typeof kinds)[number]>('すべて')
  const [limit, more] = useState(50)
  const [active, select] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const index = useMemo(() => searchIndex(w), [w])
  const matches = useMemo(() => {
    const terms = query.trim().split(/\s+/).map(norm).filter(Boolean)
    return terms.length ? index.filter((r) => terms.every((word) => r.index.includes(word))) : index
  }, [index, query])
  const counts = useMemo(
    () =>
      kinds.map((k) => (k === 'すべて' ? matches.length : matches.filter((row) => row.type === k).length)),
    [matches],
  )
  const rows = kind === 'すべて' ? matches : matches.filter((r) => r.type === kind)
  const visible = rows.slice(0, limit)
  const current = Math.min(active, visible.length - 1)
  function visit(r: Hit) {
    if (r.type === '原文' && r.source) open({ kind: 'messages', source: r.source, message: r.id })
    else
      go(
        r.type === 'TODO'
          ? 'tasks'
          : r.type === '議事録'
            ? 'notes'
            : r.type === '相手待ち'
              ? 'waiting'
              : 'inbox',
        r.id,
      )
  }
  function reset() {
    select(0)
    more(50)
    if (list.current) list.current.scrollTop = 0
  }
  return (
    <>
      <input
        ref={input}
        id="searchtext"
        role="combobox"
        aria-autocomplete="list"
        aria-controls="search-results"
        aria-expanded={visible.length > 0}
        aria-activedescendant={current < 0 ? undefined : 'hit-' + current}
        aria-label="発言者、会話名、キーワード"
        autoFocus
        placeholder="例　佐藤 移行計画"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          reset()
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229 || !visible.length) return
          if (e.key === 'Enter') {
            e.preventDefault()
            visit(visible[current])
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const next = Math.max(0, Math.min(current + (e.key === 'ArrowDown' ? 1 : -1), rows.length - 1))
            if (next >= limit) more(limit + 50)
            select(next)
            requestAnimationFrame(() =>
              document.getElementById('hit-' + next)?.scrollIntoView({ block: 'nearest' }),
            )
          }
        }}
      />
      <div className="search-types c wrap">
        {kinds.map((k, i) => (
          <button
            key={k}
            className={'tag ' + (k === kind ? 'purple' : '')}
            aria-pressed={k === kind}
            onClick={() => {
              setKind(k)
              reset()
              input.current?.focus()
            }}
          >
            {k}　{counts[i]}
          </button>
        ))}
      </div>
      <div className="search-count c between wrap">
        <span role="status">端末内の取得済みデータ　{rows.length} 件</span>
        <span>↑ ↓ で選択　Enter で開く</span>
      </div>
      <div id="search-results" ref={list} role="listbox" aria-label="検索結果">
        {visible.map((r, i) => (
          <button
            id={'hit-' + i}
            key={r.type + '-' + r.source + '-' + r.id}
            role="option"
            tabIndex={-1}
            aria-selected={i === current}
            className="choice"
            onClick={() => visit(r)}
          >
            <Tag tone={r.type === 'TODO' ? 'teal' : r.type === '原文' ? 'blue' : 'purple'}>{r.type}</Tag>
            <span className="fill">
              <b className="trunc block">{r.title}</b>
              <small className="trunc">{r.info}</small>
            </span>
            {i === current && <ArrowRight size={15} />}
          </button>
        ))}
      </div>
      {!rows.length && <Blank>一致する項目がありません。キーワードや種類を変えてください。</Blank>}
      {rows.length > limit && (
        <button className="link extra" onClick={() => more(limit + 50)}>
          さらに表示（残り {rows.length - limit} 件）
        </button>
      )}
    </>
  )
}
