import { useEffect, useRef, useState } from 'react'
import {
  ArrowRight,
  Bell,
  CalendarDays,
  ChevronRight,
  ChevronsUp,
  CircleCheckBig,
  Columns2,
  Hourglass,
  Inbox,
  LayoutList,
  MessagesSquare,
  Pause,
  Play,
  Plus,
  Search,
  Settings2,
  Sparkles,
  UsersRound,
  History,
  Link2,
  Link2Off,
  RotateCcw,
} from 'lucide-react'
import {
  request,
  useApp,
  liveItem,
  sourceOf,
  messageOf,
  accepted,
  dateTime,
  clock,
  type View,
  type Workspace,
  type Task,
  type Item,
  type Inspection,
} from './domain'
import { Avatar, Button, IconBtn, Msg } from './ui'
import { ItemDetail, TaskDetail, NoteDetail } from './Details'
import { MeetingList } from './MeetingList'

interface Route {
  view: View
  id?: string
  key: number
}
type Stream = 'inbox' | 'tasks' | 'waiting'
const sections = [
  { key: 'inbox', label: '要返信', icon: Inbox },
  { key: 'tasks', label: 'TODO', icon: CircleCheckBig },
  { key: 'waiting', label: '相手待ち', icon: Hourglass },
] as const
export function evidence(w: Workspace, id?: string) {
  const task = w.tasks.find((t) => t.id === id)
  const origins = task?.origins ?? (id ? [id] : [])
  for (const key of origins) {
    const item = w.items.find((i) => i.id === key)
    if (!item) continue
    const msg = messageOf(w, item)
    if (msg)
      return {
        source: item.source,
        message: msg.id,
        text: msg.text,
        label: msg.author + ' ・ ' + dateTime(msg.time),
      }
  }
  for (const key of origins) {
    const n = w.notes.find((n) => n.id === key)
    if (!n) continue
    const action = task && n.actions.find((a) => accepted(task, n.id, a.title))
    const cue = action && n.cues.find((c) => c.time && action.evidence.startsWith(c.time))
    return {
      source: n.source,
      message: '',
      text: cue?.text || action?.title || n.summary,
      label: n.title + ' ・ ' + (cue ? '文字起こし ' + cue.time : action ? '議事録の作業' : '議事録の要約'),
    }
  }
}
type Evidence = ReturnType<typeof evidence>

function Queue({ select, initial }: { select: (v: Stream, id: string) => void; initial: View }) {
  const { state, open, working, today, run, notify } = useApp()
  const { w } = state
  const [expanded, setExpanded] = useState<string[]>(initial === 'today' ? [] : [initial])
  const active = w.items.filter(liveItem)
  const priority = (a: Item, b: Item) => Number(b.urgent) - Number(a.urgent) || b.created - a.created
  const lists = {
    inbox: active.filter((i) => i.kind !== 'waiting').sort(priority),
    tasks: w.tasks.filter((t) => !t.done).sort((a, b) => (a.due || 'z').localeCompare(b.due || 'z')),
    waiting: active
      .filter((i) => i.kind === 'waiting')
      .sort((a, b) => Number(!!b.response) - Number(!!a.response) || priority(a, b)),
  }
  const empty = !w.sources.length && !w.tasks.length && !active.length
  return (
    <div className="desk-queue">
      <div className="desk-jumps c">
        <button onClick={() => open({ kind: 'notice', recent: true })}>
          <Bell size={16} />
          未確認の発言 <b>{state.review_count}</b>
        </button>
        <button onClick={() => open({ kind: 'candidates' })}>
          <Sparkles size={16} />
          TODO 候補 <b>{state.candidates.filter((c) => !c.hidden && !c.duplicate).length}</b>
        </button>
      </div>
      {empty && (
        <div className="desk-info">
          <h3>{w.config.user ? '最初の会話を登録' : 'Teams を使い始める'}</h3>
          <p>
            {w.config.user
              ? '右の Teams で対象の会話を開き、上部の「表示中の会話を登録」を押します。'
              : '自分宛ての依頼を判定するため、Teams の表示名と呼び名を設定してください。'}
          </p>
          <div className="c wrap">
            {!w.config.user && (
              <Button primary onClick={() => open({ kind: 'settings' })}>
                本人情報を設定
              </Button>
            )}
            <button className="link" onClick={() => open({ kind: 'demo' })}>
              サンプルを試す
            </button>
          </div>
        </div>
      )}
      {sections.map(({ key, label, icon: Icon }) => {
        const rows: (Item | Task)[] = lists[key]
        const all = expanded.includes(key)
        return (
          <section key={key} className={'desk-section ' + key}>
            <div className="desk-heading c">
              <Icon size={17} />
              <h3>{label}</h3>
              <small>{rows.length}</small>
              {key === 'tasks' && (
                <IconBtn title="TODO を追加" onClick={() => open({ kind: 'task' })}>
                  <Plus size={17} />
                </IconBtn>
              )}
              <div className="fill" />
              {rows.length > 2 && (
                <button
                  className="desk-more c"
                  onClick={() => setExpanded(all ? expanded.filter((v) => v !== key) : [...expanded, key])}
                >
                  {all ? (
                    <>
                      折りたたむ
                      <ChevronsUp size={14} />
                    </>
                  ) : (
                    <>
                      すべて見る
                      <ChevronRight size={14} />
                    </>
                  )}
                </button>
              )}
            </div>
            {!rows.length && <p className="desk-empty">現在、{label}はありません</p>}
            {(all ? rows : rows.slice(0, 2)).map((row) => {
              const task = 'origins' in row
              const person = task ? row.requester : row.author
              const who = task ? row.group : sourceOf(w, row.source)?.identity.title
              const due = task ? row.due : row.follow_up
              const msg = !task && messageOf(w, row)
              const time = due ? clock(due, today) : msg ? clock(msg.time, today) : ''
              return (
                <div className="desk-line c" key={row.id}>
                  {task ? (
                    <button
                      className="desk-done"
                      title={'完了にする　' + row.title}
                      disabled={working}
                      onClick={async () => {
                        if (
                          (await run({ op: 'task', id: row.id, action: 'done', done: true })) !== undefined
                        ) {
                          // Keep task completion reversible, as in the full task view.
                          notify(
                            'TODO を完了しました',
                            () => void run({ op: 'task', id: row.id, action: 'done', done: false }),
                          )
                        }
                      }}
                    >
                      <span />
                    </button>
                  ) : (
                    <Avatar name={person} size={32} />
                  )}
                  <button
                    className="fill desk-select"
                    disabled={working}
                    onClick={() => select(key, row.id)}
                    title={row.title}
                  >
                    <span className="c">
                      <b className="trunc fill">{row.title}</b>
                      {time && <time className={due && due.slice(0, 10) <= today ? 'soon' : ''}>{time}</time>}
                    </span>
                    <span className="c">
                      {!task && (row.stale || row.status === 'unknown' || row.urgent || row.response) && (
                        <em>
                          {row.stale
                            ? '更新あり'
                            : row.status === 'unknown'
                              ? '要確認'
                              : row.response
                                ? '返信あり'
                                : '優先'}
                        </em>
                      )}
                      <small className="trunc">
                        {[person, who && (!person || !who.includes(person)) ? who : '']
                          .filter(Boolean)
                          .join(' ・ ') || '個人'}
                      </small>
                    </span>
                  </button>
                </div>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}

function SamplePane({ proof }: { proof: Evidence }) {
  const { state } = useApp()
  const s = sourceOf(state.w, proof?.source || '') || state.w.sources[0]
  return (
    <div className="desk-sample">
      {s && (
        <>
          <div className="c">
            <UsersRound size={22} />
            <h2>{s.identity.title}</h2>
            <small>サンプルの会話</small>
          </div>
          {s.messages.map((m) => (
            <Msg key={m.id} m={m} focus={m.id === proof?.message} />
          ))}
          {!s.messages.length && <p>この会話に保存された発言はありません。</p>}
        </>
      )}
    </div>
  )
}
function TeamsDock({ proof, linked, toggle }: { proof: Evidence; linked: boolean; toggle: () => void }) {
  const { state, open, working, run, modal } = useApp()
  const { w, demo, lab } = state
  const [hint, setHint] = useState('')
  const [inspectError, fail] = useState('')
  const blocked = !!modal
  const chain = useRef(Promise.resolve())
  useEffect(() => {
    if (!demo && !lab) {
      chain.current = chain.current
        .then(async () => {
          await request({ op: 'dock_cover', covered: blocked })
        })
        .catch(() => fail('画面を切り替えられません。一覧表示に戻ってください。'))
    }
  }, [blocked, lab, demo])
  useEffect(() => {
    if (lab || demo) return
    let stopped = false
    let timer: number
    const poll = async () => {
      const s = await request<{ host: string | null; blocked: boolean }>({ op: 'signin_status' }).catch(
        () => null,
      )
      if (stopped) return
      setHint(s?.blocked ? '認証先への移動を停止しました' : s?.host ? '組織の認証先　' + s.host : '')
      timer = window.setTimeout(poll, 1800)
    }
    void poll()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [lab, demo])
  const inspect = async () => {
    if (!w.config.user) {
      open({ kind: 'settings' })
      return
    }
    const info = await run<Inspection>({ op: 'inspect' })
    if (info) open({ kind: 'inspect', info })
  }
  const diagnose = async () => {
    const counts = await run<Record<string, number>>({ op: 'diagnose' })
    if (counts) open({ kind: 'diagnose', counts })
  }
  const warning = inspectError || hint
  const linkTitle = linked ? '原文連動をオフにする' : '原文連動をオンにする（既読になる場合があります）'
  const brief =
    warning ||
    proof?.text ||
    '監視中は会話を自動で開きません。表示中の会話や原文への移動で既読になることがあります。'
  return (
    <section className="desk-right">
      <div className="desk-toolbar c">
        <MessagesSquare size={20} />
        <b>Teams</b>
        <button className="desk-link c" title={linkTitle} aria-pressed={linked} onClick={toggle}>
          {linked ? <Link2 size={15} /> : <Link2Off size={15} />}原文連動 {linked ? 'ON' : 'OFF'}
        </button>
        <span className="fill" />
        {!demo && (
          <>
            {!lab && (
              <IconBtn
                title="サインインをやり直す"
                disabled={working}
                onClick={() => run({ op: 'teams', visible: true, restart: true })}
              >
                <RotateCcw size={17} />
              </IconBtn>
            )}
            <button disabled={working} onClick={diagnose}>
              読み取りテスト
            </button>
            <Button primary disabled={working} onClick={inspect}>
              <Plus size={16} />
              表示中の会話を登録
            </Button>
          </>
        )}
      </div>
      <div className="desk-proof c" role="status">
        <div className="fill">
          {proof && !warning && <b className="trunc">{proof.label}　・　保存した内容</b>}
          <p className={(proof ? 'trunc' : '') + (warning ? ' soon' : '')} title={brief}>
            {brief}
          </p>
        </div>
        {proof?.message && !warning && (
          <button
            className="link c"
            onClick={() => open({ kind: 'messages', source: proof.source, message: proof.message })}
          >
            原文一覧
            <ArrowRight size={14} />
          </button>
        )}
      </div>
      {demo || lab ? (
        <SamplePane proof={linked ? proof : undefined} />
      ) : (
        <div className="desk-canvas">
          {blocked ? 'ダイアログを閉じると Teams に戻ります。' : 'Teams を表示しています…'}
        </div>
      )}
    </section>
  )
}

export function Desk({ route }: { route: Route }) {
  const { state, working, go, open, teams, run } = useApp()
  const { w, monitor: m, demo } = state
  const [linked, setLinked] = useState(() => localStorage.getItem('assist.linked') !== 'off')
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [selected, setSelected] = useState<string>()
  const item = w.items.find((i) => i.id === route.id)
  const task = w.tasks.find((t) => t.id === route.id)
  const note = w.notes.find((n) => n.id === route.id)
  const detail = item || task || note
  const meetings = route.view === 'notes'
  const proof = evidence(w, detail?.id || (meetings ? undefined : selected))
  useEffect(() => {
    const back = () => go(meetings ? 'notes' : 'today')
    window.addEventListener('assist-back', back)
    return () => window.removeEventListener('assist-back', back)
  }, [meetings, go])
  const select = (v: Stream, id: string) => {
    setSelected(id)
    go(v, id)
    const e = evidence(w, id)
    if (!demo && linked && e?.source) void teams(e.source, e.message)
  }
  const status = demo
    ? 'サンプル'
    : w.paused
      ? '監視を一時停止中'
      : working
        ? '処理中'
        : !m
          ? '監視を準備中'
          : m.error
            ? 'Teams の表示を確認'
            : m.source
              ? '表示中の会話を監視'
              : m.rows
                ? '一覧の表示を監視'
                : '会話の登録待ち'
  const more =
    m?.error ||
    m?.reason ||
    w.last_error ||
    (m?.rows
      ? '一覧 ' + m.rows + '件中　未読表示 ' + m.unread + '　メンション表示 ' + m.mentioned
      : '一覧の表示を検出できません')
  const active = demo || (!w.paused && m && !m.error)
  return (
    <div className="desk">
      <section className="desk-left">
        <div className="desk-top c">
          <img src="/logo.svg" width={30} height={30} alt="" />
          <b>Teams Assist</b>
          <span className="fill" />
          <IconBtn title="検索" onClick={() => open({ kind: 'search' })}>
            <Search size={18} />
          </IconBtn>
          <IconBtn title="確認する会話" onClick={() => open({ kind: 'sources' })}>
            <MessagesSquare size={18} />
          </IconBtn>
          <IconBtn title="履歴" onClick={() => open({ kind: 'history' })}>
            <History size={18} />
          </IconBtn>
          <IconBtn
            title={demo ? 'サンプルを終了' : '設定'}
            onClick={() => open(demo ? { kind: 'demo' } : { kind: 'settings' })}
          >
            <Settings2 size={18} />
          </IconBtn>
          <IconBtn
            title="従来の一覧を広げる"
            disabled={working}
            onClick={() => run({ op: 'dock', enabled: false })}
          >
            <Columns2 size={18} />
          </IconBtn>
        </div>
        <nav className="desk-tabs c">
          <button aria-pressed={!meetings} onClick={() => go('today')}>
            <LayoutList size={17} />
            対応一覧
          </button>
          <button aria-pressed={meetings} onClick={() => go('notes')}>
            <CalendarDays size={17} />
            会議・議事録
          </button>
        </nav>
        {detail ? (
          <section className="details" key={detail.id}>
            {item ? (
              <ItemDetail
                item={item}
                text={drafts[item.id] ?? item.draft}
                setText={(value) => setDrafts({ ...drafts, [item.id]: value })}
              />
            ) : task ? (
              <TaskDetail task={task} />
            ) : note ? (
              <NoteDetail note={note} />
            ) : null}
          </section>
        ) : (
          <div className="desk-scroll" key={route.key}>
            {meetings ? <MeetingList /> : <Queue select={select} initial={route.view} />}
          </div>
        )}
        <div className="desk-foot c">
          <span className={'desk-light' + (active ? ' active' : '')} />
          <div className="fill">
            <b>{status}</b>
            {!demo && m && !w.paused && (
              <small>　{dateTime(new Date(m.at * 1000).toISOString()).slice(-5)}</small>
            )}
            <p className="trunc" title={more}>
              {demo
                ? 'サンプルのため Teams に接続していません'
                : w.paused
                  ? '自動取り込みを停止しました'
                  : m
                    ? more
                    : 'Teams にサインインしてください'}
            </p>
          </div>
          {!demo && (
            <IconBtn
              title={w.paused ? '監視を再開' : '監視を一時停止'}
              onClick={() => run({ op: 'pause', paused: !w.paused })}
            >
              {w.paused ? <Play size={16} /> : <Pause size={16} />}
            </IconBtn>
          )}
        </div>
      </section>
      <TeamsDock
        proof={proof}
        linked={linked}
        toggle={() => {
          localStorage.setItem('assist.linked', linked ? 'off' : 'on')
          setLinked(!linked)
        }}
      />
    </div>
  )
}
