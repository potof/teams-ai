import { useEffect, useState } from 'react'
import {
  Columns2,
  ArrowLeft,
  ArrowRight,
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Bell,
  CalendarDays,
  ListPlus,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  CircleCheckBig,
  ClipboardList,
  FileText,
  History,
  Hourglass,
  Inbox,
  LoaderCircle,
  Menu,
  MessagesSquare,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Upload,
  UserRound,
  UsersRound,
} from 'lucide-react'
import {
  type Inspection,
  type Item,
  type Task,
  type Note,
  type View,
  clock,
  liveItem,
  messageOf,
  request,
  sourceIssue,
  sourceOf,
  stamp,
  due,
  dateTime,
  useApp,
  views,
  types,
  via,
  statuses,
} from './domain'
import { Avatar, Blank, Button, Dot, IconBtn, Mark, Tag } from './ui'
import { Today } from './Today'
import { ItemDetail, TaskDetail, NoteDetail } from './Details'

const icons = {
  today: CalendarDays,
  inbox: Inbox,
  tasks: CircleCheckBig,
  waiting: Hourglass,
  notes: FileText,
}
const tabs: Record<View, string[]> = {
  today: [],
  inbox: ['未対応', '優先', '保留', '履歴'],
  tasks: ['進行中', '今日まで', '完了'],
  waiting: ['確認待ち', '返信あり', '保留', '履歴'],
  notes: ['すべて', '今日', '過去の会議'],
}

function TopBar() {
  const { state, open, run, working, today } = useApp()
  const { w, demo, lab } = state
  const { config } = w
  const monitored = (!demo && !lab) || config.automatic
  const active = monitored && !w.paused
  const issue = w.deliveries.some((d) => d.state === 'unknown') || w.last_error || w.sources.some(sourceIssue)
  const desc = demo ? 'サンプル' : lab ? '試験環境' : ''
  return (
    <header className="bar">
      <div className="c logo">
        <IconBtn className="menu" title="メニュー" onClick={() => open({ kind: 'menu' })}>
          <Menu size={20} />
        </IconBtn>
        <img src="/logo.svg" alt="" width="36" height="36" />
        <b>Teams Assist</b>
        {desc && (
          <button className="demo" onClick={() => open({ kind: demo ? 'demo' : 'help' })}>
            {desc}
          </button>
        )}
      </div>
      <button className="search" title="検索" onClick={() => open({ kind: 'search' })}>
        <Search size={17} />
        <span className="trunc">メッセージ、TODO、議事録を検索</span>
        <kbd>Ctrl K</kbd>
      </button>
      <div className="c barend">
        <button
          className={'barstatus c ' + (active ? '' : 'paused')}
          onClick={() =>
            monitored
              ? run(
                  { op: 'pause', paused: !w.paused },
                  w.paused ? '自動確認を再開しました' : '自動確認を一時停止しました',
                )
              : open({ kind: 'settings', tab: 1 })
          }
          title={active ? '自動確認を一時停止' : monitored ? '自動確認を再開' : '定期確認を設定'}
        >
          <span className="pilot" />
          <span className="statusText">
            {working ? '処理中' : active ? '自動確認中' : monitored ? '一時停止中' : '手動確認'}
          </span>
          {working ? (
            <LoaderCircle className="spin" size={15} />
          ) : active ? (
            <Pause size={14} />
          ) : (
            <Play size={14} />
          )}
        </button>
        <span className="divider" />
        <IconBtn title="お知らせ" className="bell" onClick={() => open({ kind: 'notice' })}>
          <Bell size={18} />
          {(issue ||
            state.review_count > 0 ||
            w.items.some(
              (i) =>
                liveItem(i) &&
                (i.urgent ||
                  (i.kind === 'waiting' &&
                    (i.response || (i.follow_up && i.follow_up.slice(0, 10) <= today)))),
            ) ||
            w.tasks.some((t) => !t.done && t.due && t.due.slice(0, 10) <= today)) && <i />}
        </IconBtn>
        <button
          className="profile c"
          title={demo ? 'サンプルを終了' : '個人設定'}
          onClick={() => open(demo ? { kind: 'demo' } : { kind: 'settings' })}
        >
          {config.user ? <Avatar name={config.user} size={30} /> : <UserRound size={21} />}
          <span className="trunc">{config.user || '設定'}</span>
        </button>
      </div>
    </header>
  )
}
function Side({ view, group, setGroup }: { view: View; group: string; setGroup: (g: string) => void }) {
  const { state, groups, open, go, sync, teams, working, run } = useApp()
  const { w, demo } = state
  const issue = w.last_error || w.sources.some(sourceIssue)
  const counts = {
    today: undefined,
    inbox: w.items.filter((it) => it.kind !== 'waiting' && liveItem(it)).length,
    tasks: w.tasks.filter((t) => !t.done).length,
    waiting: w.items.filter((it) => it.kind === 'waiting' && liveItem(it)).length,
    notes: w.notes.length,
  }
  return (
    <aside className="side">
      <div className="sidelabel">ワークスペース</div>
      {views.map((v) => {
        const Icon = icons[v]
        return (
          <button
            className={'navitem ' + (view === v ? 'chosen' : '')}
            key={v}
            title={types[v]}
            aria-label={types[v]}
            aria-keyshortcuts={'Control+' + (views.indexOf(v) + 1)}
            aria-current={view === v ? 'page' : undefined}
            onClick={() => go(v)}
          >
            <Icon size={19} />
            <span>{types[v]}</span>
            {counts[v] != null && <span className="navcount">{counts[v]}</span>}
          </button>
        )
      })}
      <div className="hr" />
      <button
        className="navitem"
        title="Teams と分割表示"
        disabled={working}
        onClick={async () => {
          if ((await run({ op: 'dock', enabled: true })) !== undefined) go('today')
        }}
      >
        <Columns2 size={19} />
        <span>Teams と分割表示</span>
      </button>
      <button className="navitem" onClick={() => open({ kind: 'sources' })} title="確認する会話">
        <MessagesSquare size={19} />
        <span>確認する会話</span>
        {issue && <CircleAlert size={15} color="#bb6b37" />}
      </button>
      {!demo && (
        <button className="navitem" onClick={() => teams()} title="Teams を開く">
          <UsersRound size={19} />
          <span>Teams を開く</span>
        </button>
      )}
      {groups.length > 0 && (
        <>
          <div className="sidelabel filter-label">チームで絞り込み</div>
          {groups.map((g) => (
            <button
              key={g}
              className={'area ' + (group === g ? 'active' : '')}
              title={g}
              aria-pressed={group === g}
              onClick={() => setGroup(group === g ? '' : g)}
            >
              <Dot name={g} />
              <span className="trunc fill">{g}</span>
              {group === g && <Check size={14} />}
            </button>
          ))}
        </>
      )}
      <div className="sidebottom">
        {demo && (
          <button className="navitem exit-demo" title="サンプルを終了" onClick={() => open({ kind: 'demo' })}>
            <ArrowLeft size={17} />
            <span>サンプルを終了</span>
          </button>
        )}
        <div className="sync">
          <button
            className={'c ' + (issue ? 'needs' : '')}
            disabled={working}
            onClick={() => (issue ? open({ kind: 'sources' }) : sync())}
          >
            {issue ? (
              <CircleAlert size={16} />
            ) : w.last_sync ? (
              <CheckCircle2 size={16} />
            ) : (
              <RefreshCw size={16} />
            )}
            {working ? '処理中' : issue ? '取得状況を確認' : w.last_sync ? '同期済み' : '今すぐ同期'}
          </button>
          <small>{w.last_sync ? '最終確認　' + stamp(w.last_sync).slice(-5) : 'まだ同期していません'}</small>
        </div>
        <button className="navitem" title="実行履歴" onClick={() => open({ kind: 'history' })}>
          <History size={18} />
          <span>実行履歴</span>
        </button>
        <button className="navitem" title="設定" onClick={() => open({ kind: 'settings' })}>
          <Settings2 size={18} />
          <span>設定</span>
        </button>
      </div>
    </aside>
  )
}

function Welcome() {
  const { state, open, teams, importFile, run, go } = useApp()
  const configured = !!state.w.config.user
  return (
    <section className="welcome">
      <div className="welcome-box">
        <div className="c welcome-badge">
          <img src="/logo.svg" width="34" height="34" alt="" />
          Teams Assist
        </div>
        <h1>{configured ? '確認する会話を選びましょう' : '会話から、今日の仕事を整理。'}</h1>
        <p>
          依頼や約束を拾って、返信と TODO をひとつの画面で確認できます。
          <br />
          会議の文字起こしは Markdown の議事録として保存します。
        </p>
        <div className="welcome-grid">
          <div className="start-list">
            <button className="start-card" onClick={() => open({ kind: 'settings' })}>
              <div className={'blockicon ' + (configured ? 'teal' : 'purple')}>
                {configured ? <Check size={21} /> : <UserRound size={20} />}
              </div>
              <div className="fill">
                <b>{configured ? state.w.config.user : '自分の表示名を入力'}</b>
                <small>
                  {configured ? '名前や呼び名を変更できます' : 'Teams での自分の発言を判断するために使います'}
                </small>
              </div>
              <ChevronRight size={17} />
            </button>
            <button
              className="start-card"
              onClick={() => (configured ? teams() : open({ kind: 'settings' }))}
            >
              <div className="blockicon blue">
                <MessagesSquare size={21} />
              </div>
              <div className="fill">
                <b>{state.lab ? '模擬 Teams を開く' : 'Teams を開いて会話を登録'}</b>
                <small>登録した会話は表示中に自動確認します</small>
              </div>
              <ChevronRight size={17} />
            </button>
            <button className="start-card" onClick={importFile}>
              <div className="blockicon teal">
                <FileText size={21} />
              </div>
              <div className="fill">
                <b>文字起こしから議事録を作る</b>
                <small>VTT・DOCX・TXT を今すぐ取り込めます</small>
              </div>
              <ChevronRight size={17} />
            </button>
          </div>
          <div className="tour">
            <div className="tour-art" aria-hidden>
              <div className="mock-bubble">
                <span className="mock-face">佐</span>
                <div>
                  資料を明日までに
                  <br />
                  共有できますか？
                </div>
              </div>
              <div className="mock-check">
                <CheckCircle2 size={18} />
                資料を共有する<Tag tone="purple">明日</Tag>
              </div>
            </div>
            <h2>まずはサンプルで</h2>
            <p>架空のデータで返信の承認や TODO の登録を試せます。</p>
            <Button
              primary
              onClick={async () => {
                if ((await run({ op: 'demo', enabled: true })) !== undefined) go('today')
              }}
            >
              サンプルを試す
              <ArrowRight size={16} />
            </Button>
          </div>
        </div>
        <div className="welcome-foot c">
          <span>投稿は初期設定でオフです。社内 AI は接続先を設定した場合のみ使います。</span>
          <button className="link" onClick={() => open({ kind: 'help' })}>
            使い方
          </button>
        </div>
      </div>
    </section>
  )
}
function InboxRow({ item }: { item: Item }) {
  const { state, today } = useApp()
  const src = sourceOf(state.w, item.source),
    m = messageOf(state.w, item)
  const wait = item.kind === 'waiting'
  const tone = item.urgent
    ? 'red'
    : wait
      ? 'orange'
      : item.kind === 'promise'
        ? 'teal'
        : item.kind === 'check'
          ? 'orange'
          : 'blue'
  return (
    <>
      <Avatar name={item.author} />
      <div className="fill">
        <div className="who c between">
          <span className="trunc">{item.author || '投稿者不明'}</span>
          <time>{m ? clock(m.time, today) : stamp(item.created)}</time>
        </div>
        <b className="trunc">{item.title}</b>
        <div className="line trunc">{m?.text || item.summary}</div>
        <div className="mini">
          {item.status !== 'open' ? (
            <Tag tone={item.status === 'unknown' ? 'red' : ''}>{statuses[item.status]}</Tag>
          ) : item.stale ? (
            <Tag tone="red">原文を要確認</Tag>
          ) : (
            <Tag tone={item.response ? 'teal' : tone}>
              {item.response ? (wait ? '返信あり' : '後続の発言あり') : item.tag || '確認'}
            </Tag>
          )}
          {src?.group && <Dot name={src.group} />}
          <span className="trunc">{src?.identity.title || '参照元なし'}</span>
          {item.urgent && item.status === 'open' && <span className="newdot" />}
        </div>
      </div>
    </>
  )
}
function TaskRow({ task }: { task: Task }) {
  const { today } = useApp()
  return (
    <>
      <Mark on={task.done} />
      <div className="fill">
        <b>{task.title}</b>
        <div className="mini">
          <Tag
            tone={
              !task.done && task.due && task.due.slice(0, 10) <= today ? 'red' : task.done ? 'teal' : 'blue'
            }
          >
            {task.done ? '完了' : due(task.due)}
          </Tag>
          {task.group && <Dot name={task.group} />}
          <span className="trunc">{task.group || task.requester}</span>
          {task.steps.length > 0 && (
            <span className="push c">
              <ClipboardList size={14} />
              {task.steps.filter((s) => s.done).length}/{task.steps.length}
            </span>
          )}
        </div>
      </div>
    </>
  )
}
function NoteRow({ note }: { note: Note }) {
  const { state } = useApp()
  const s = sourceOf(state.w, note.source)
  return (
    <>
      <span className="blockicon purple">
        <FileText size={20} />
      </span>
      <div className="fill">
        <div className="c between">
          <time>{dateTime(note.started)}</time>
          <Tag tone={note.path ? 'teal' : 'purple'}>{note.path ? '保存済み' : via(note.via)}</Tag>
        </div>
        <b className="trunc">
          {note.title}
          {note.revision > 1 ? ' ・第' + note.revision + '版' : ''}
        </b>
        <div className="line trunc">{note.edited ? note.markdown : note.summary}</div>
        <div className="mini">
          {s?.group && (
            <>
              <Dot name={s.group} />
              {s.group}
            </>
          )}
          <span className="trunc">アクション {note.actions.length} 件</span>
        </div>
      </div>
    </>
  )
}

interface Route {
  view: View
  tab: number
  id?: string
  key: number
}
export function Shell({ route }: { route: Route }) {
  const { state, today, open, go, importFile, sync, working } = useApp()
  const { w } = state
  const [group, setGroup] = useState('')
  const [data, setData] = useState(route)
  const [reverse, setReverse] = useState(false)
  const [reading, setReading] = useState(!!route.id)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  useEffect(() => {
    setData(route)
    setReading(!!route.id)
    if (route.id) setGroup('')
    setReverse(false)
  }, [route])
  useEffect(() => {
    const back = () => setReading(false)
    window.addEventListener('assist-back', back)
    return () => window.removeEventListener('assist-back', back)
  }, [])
  const { view, tab } = data
  const sourceGroup = (source: string) => !group || sourceOf(w, source)?.group === group
  let rows: (Task | Item | Note)[]
  if (view === 'today') rows = []
  else if (view === 'tasks') {
    rows = w.tasks.filter(
      (t) =>
        (!group || t.group === group) &&
        (tab === 2 ? t.done : !t.done && (!tab || (!!t.due && t.due.slice(0, 10) <= today))),
    )
    if (tab === 1) rows.sort((a, b) => (a as Task).due.localeCompare((b as Task).due))
  } else if (view === 'notes') {
    rows = w.notes.filter(
      (n) => sourceGroup(n.source) && (tab === 0 || n.started.startsWith(today) === (tab === 1)),
    )
  } else {
    const waiting = view === 'waiting'
    rows = w.items.filter(
      (it) =>
        sourceGroup(it.source) &&
        (it.kind === 'waiting') === waiting &&
        (tab === 0
          ? liveItem(it)
          : tab === 1
            ? liveItem(it) && (waiting ? !!it.response : it.urgent)
            : tab === 2
              ? it.status === 'held'
              : ['done', 'ignored'].includes(it.status)),
    )
    rows.sort(
      (a, b) =>
        Number((b as Item).status === 'unknown') - Number((a as Item).status === 'unknown') ||
        Number((b as Item).urgent) - Number((a as Item).urgent) ||
        b.created - a.created,
    )
  }
  if (reverse) rows.reverse()
  const selected = rows.find((x) => x.id === data.id) || rows[0]
  // A higher-priority arrival must not replace the conversation being read.
  const selectedId = selected?.id
  useEffect(() => {
    if (selectedId && !rows.some((x) => x.id === data.id) && data.key === route.key)
      setData((old) => ({ ...old, id: selectedId }))
  }, [selectedId, data.id, data.key, route.key])
  const filter = (g: string) => {
    setGroup(g)
    setData({ ...data, id: undefined, tab: 0 })
    setReading(false)
  }
  const initial =
    !state.demo &&
    !w.sources.length &&
    !w.items.length &&
    !w.notes.length &&
    !w.tasks.length &&
    view === 'inbox'
  const hasIssues = w.deliveries.some((d) => d.state === 'unknown')
  return (
    <main>
      <TopBar />
      <div
        className={
          'body ' +
          (reading && selected ? 'reading ' : '') +
          (initial ? 'welcome-page' : view === 'today' ? 'today-page' : '')
        }
      >
        <Side view={view} group={group} setGroup={filter} />
        {initial ? (
          <Welcome />
        ) : view === 'today' ? (
          <Today group={group} reset={() => filter('')} />
        ) : (
          <>
            <section className="queue" aria-label="一覧">
              <div className="qhead">
                <div className="c between qtitle">
                  <h1 className="c">
                    {types[view]} <small>{rows.length} 件</small>
                  </h1>
                  <div className="c q-actions">
                    <IconBtn title="並び順を反転" onClick={() => setReverse(!reverse)}>
                      {reverse ? <ArrowUpNarrowWide size={18} /> : <ArrowDownWideNarrow size={18} />}
                    </IconBtn>
                    {view === 'tasks' ? (
                      <>
                        <IconBtn title="TODO 候補" onClick={() => open({ kind: 'candidates', group })}>
                          <ListPlus size={19} />
                        </IconBtn>
                        <IconBtn title="TODO を追加" onClick={() => open({ kind: 'task', group })}>
                          <Plus size={20} />
                        </IconBtn>
                      </>
                    ) : view === 'notes' ? (
                      <IconBtn title="文字起こしを取り込む" onClick={importFile}>
                        <Upload size={18} />
                      </IconBtn>
                    ) : (
                      <IconBtn title="今すぐ同期" disabled={working} onClick={() => sync()}>
                        <RefreshCw className={working ? 'spin' : ''} size={17} />
                      </IconBtn>
                    )}
                  </div>
                </div>
                {group && (
                  <button className="group-filter c" onClick={() => filter('')}>
                    <Dot name={group} />
                    {group} ×
                  </button>
                )}
                <div className="tabs">
                  {tabs[view].map((choice, n) => (
                    <button
                      key={choice}
                      aria-pressed={tab === n}
                      className={tab === n ? 'active' : ''}
                      onClick={() => {
                        setData({ ...data, id: undefined, tab: n })
                        setReading(false)
                      }}
                    >
                      {choice}
                    </button>
                  ))}
                </div>
              </div>
              <div className="scroll" key={route.key + '-' + tab + '-' + group}>
                {hasIssues ? (
                  <button className="listing-alert c" onClick={() => open({ kind: 'history' })}>
                    <CircleAlert size={15} />
                    送信結果を確認してください
                    <ChevronRight size={14} />
                  </button>
                ) : w.last_error ? (
                  <button className="listing-alert c" onClick={() => open({ kind: 'notice' })}>
                    <CircleAlert size={15} />
                    取得・解析状況を確認
                    <ChevronRight size={14} />
                  </button>
                ) : null}
                {rows.map((x) => (
                  <button
                    key={x.id}
                    className={
                      'rowitem ' +
                      (selected?.id === x.id ? 'selected ' : '') +
                      (view === 'tasks' ? 'taskrow ' : '') +
                      ('done' in x && x.done ? 'done' : '')
                    }
                    aria-current={selected?.id === x.id ? 'true' : undefined}
                    onKeyDown={(e) => {
                      if (
                        e.nativeEvent.isComposing ||
                        e.altKey ||
                        e.ctrlKey ||
                        e.shiftKey ||
                        !['ArrowUp', 'ArrowDown'].includes(e.key)
                      )
                        return
                      e.preventDefault()
                      const next =
                        e.key === 'ArrowDown'
                          ? e.currentTarget.nextElementSibling
                          : e.currentTarget.previousElementSibling
                      if (next instanceof HTMLButtonElement && next.classList.contains('rowitem')) {
                        next.focus()
                        next.click()
                      }
                    }}
                    onClick={() => {
                      setData({ ...data, id: x.id })
                      setReading(true)
                    }}
                  >
                    {'steps' in x ? (
                      <TaskRow task={x} />
                    ) : 'markdown' in x ? (
                      <NoteRow note={x} />
                    ) : (
                      <InboxRow item={x} />
                    )}
                  </button>
                ))}
                {rows.length === 0 && (
                  <Blank icon={<Inbox size={31} />}>
                    {tab || group
                      ? 'この条件の項目はありません'
                      : view === 'inbox'
                        ? '未対応の項目はありません'
                        : types[view] + ' はまだありません'}
                    <div className="spacer" />
                    {view === 'tasks' ? (
                      <Button onClick={() => open({ kind: 'task', group })}>TODO を追加</Button>
                    ) : view === 'notes' ? (
                      <Button onClick={importFile}>文字起こしを取り込む</Button>
                    ) : (
                      <Button onClick={() => open({ kind: 'sources' })}>確認する会話</Button>
                    )}
                  </Blank>
                )}
              </div>
            </section>
            <section className="details" aria-label="詳細" key={selected?.id ?? 'empty'}>
              {selected ? (
                'steps' in selected ? (
                  <TaskDetail task={selected} />
                ) : 'markdown' in selected ? (
                  <NoteDetail note={selected} />
                ) : (
                  <ItemDetail
                    item={selected}
                    text={drafts[selected.id] ?? selected.draft}
                    setText={(s) => setDrafts((old) => ({ ...old, [selected.id]: s }))}
                  />
                )
              ) : (
                <Blank icon={<CheckCircle2 size={34} />}>項目を選択すると、ここに詳細が表示されます。</Blank>
              )}
            </section>
          </>
        )}
      </div>
      <nav className="mobile">
        {views.map((v) => {
          const Icon = icons[v]
          return (
            <button key={v} className={view === v ? 'active' : ''} onClick={() => go(v)}>
              <Icon size={19} />
              {types[v]}
            </button>
          )
        })}
      </nav>
    </main>
  )
}
interface Simulated {
  title: string
  options: string[]
  messages: { author: string; text: string; liked: boolean }[]
}
export function TeamsPanel() {
  const { state, working, run, open } = useApp()
  const [data, setData] = useState<Simulated>()
  type SigninStatus = { host: string | null; blocked: boolean }
  const [signin, setSignin] = useState<SigninStatus | null>(null)
  useEffect(() => {
    if (state.lab) return
    let stopped = false
    let timer: number | undefined
    const poll = async () => {
      const next = await request<SigninStatus | null>({
        op: 'signin_status',
      }).catch(() => null)
      if (stopped) return
      setSignin((prev) => (prev?.host === next?.host && prev?.blocked === next?.blocked ? prev : next))
      timer = window.setTimeout(poll, 1000)
    }
    void poll()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [state.lab])
  const signinHint = signin?.blocked
    ? '認証先への移動を停止しました'
    : signin?.host
      ? '組織の認証先　' + signin.host
      : ''
  const [error, setError] = useState('')
  const select = async (select?: number) => setData(await request<Simulated>({ op: 'fixture', select }))
  useEffect(() => {
    if (state.lab) void select()
  }, [state.lab])
  async function inspect() {
    if (!state.w.config.user) {
      setError('一覧に戻り、設定で自分の表示名を入力してください。')
      return
    }
    const info = await run<Inspection>({ op: 'inspect' })
    if (info) open({ kind: 'inspect', info })
  }
  return (
    <div className="manual">
      <div className="manual-header c">
        <button className="c" disabled={working} onClick={() => run({ op: 'teams', visible: false })}>
          <ArrowLeft size={18} />
          {state.check ? '手順に戻る' : '一覧に戻る'}
        </button>
        <span className="divider" />
        <b>{state.lab ? '模擬 Teams' : 'Teams'}</b>
        <span className="fill trunc" role="status" title={signinHint || undefined}>
          {error ||
            signinHint ||
            (state.check
              ? 'テスト専用 ・ 手動で会話を開いてください'
              : '手動操作中・自動確認を停止しています')}
        </span>
        {!state.lab && (
          <button
            className="c"
            disabled={working}
            title="Teams の開始ページから再試行します。入力中の内容は失われます。"
            onClick={() => run({ op: 'teams', visible: true, restart: true })}
          >
            サインインをやり直す
          </button>
        )}
        <button
          className="c"
          disabled={working}
          onClick={async () => {
            const counts = await run<Record<string, number>>({ op: 'diagnose' })
            if (counts) open({ kind: 'diagnose', counts })
          }}
        >
          読み取りテスト
        </button>
        {!state.check && (
          <Button primary disabled={working} onClick={inspect}>
            <Plus size={17} />
            表示中の会話を登録
          </Button>
        )}
      </div>
      {state.lab && data ? (
        <div className="fixture">
          <div className="c">
            <Tag tone="orange">オフライン試験専用</Tag>
            <b>鈴木 遥　テスト株式会社</b>
          </div>
          <div className="c">
            {data.options.map((title, i) => (
              <Button primary={title === data.title} key={title} onClick={() => select(i)}>
                {title}
              </Button>
            ))}
          </div>
          <h2>{data.title}</h2>
          {data.messages.map((m, i) => (
            <div key={i} className="source">
              <Avatar name={m.author} />
              <div>
                <b>{m.author}</b>
                <p>
                  {m.text} {m.liked ? '👍' : ''}
                </p>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="startup">
          <LoaderCircle className="spin" size={26} />
          Teams を表示しています
        </div>
      )}
    </div>
  )
}
