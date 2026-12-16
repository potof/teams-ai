import type { ReactNode } from 'react'
import {
  AlertTriangle,
  CalendarClock,
  ChevronRight,
  Circle,
  CircleCheckBig,
  FileText,
  Hourglass,
  Inbox,
  ListPlus,
  MessagesSquare,
  Plus,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react'
import {
  clock,
  dateTime,
  due,
  liveItem,
  messageOf,
  sourceIssue,
  sourceOf,
  stamp,
  useApp,
  type Item,
  type Task,
} from './domain'
import { Avatar, Button, Dot, IconBtn, Tag } from './ui'

function Panel({
  title,
  icon,
  count,
  show,
  action,
  children,
}: {
  title: string
  icon: ReactNode
  count?: number
  show: () => void
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section aria-label={title} className="day-panel">
      <div className="day-heading c">
        {icon}
        <h2>{title}</h2>
        {count != null && <span className="day-count">{count}</span>}
        <div className="push c">
          {action}
          <button className="link" aria-label={title + 'をすべて表示'} onClick={show}>
            すべて
            <ChevronRight size={14} />
          </button>
        </div>
      </div>
      {children}
    </section>
  )
}
function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="day-empty c">
      <CircleCheckBig size={18} />
      {children}
    </div>
  )
}
function Conversation({ item: i }: { item: Item }) {
  const {
    state: { w },
    go,
    today,
  } = useApp()
  const s = sourceOf(w, i.source)
  const msg = messageOf(w, i)
  const waiting = i.kind === 'waiting'
  return (
    <button
      className={'day-row c ' + (waiting ? '' : 'reply-day')}
      onClick={() => go(waiting ? 'waiting' : 'inbox', i.id)}
    >
      <Avatar name={i.author} size={waiting ? 32 : 38} />
      <span className="fill">
        <span className="c day-who">
          <span className="trunc">{i.author || '投稿者不明'}</span>
          {s && s.identity.title !== i.author && <span className="trunc day-origin">{s.identity.title}</span>}
          {!waiting && msg?.time && <time className="push">{clock(msg.time, today)}</time>}
        </span>
        <span className="c day-title">
          {i.status === 'unknown' ? (
            <Tag tone="red">送信要確認</Tag>
          ) : i.stale ? (
            <Tag tone="orange">原文を要確認</Tag>
          ) : (
            i.urgent && <Tag tone="red">優先</Tag>
          )}
          <b className="trunc">{i.title}</b>
        </span>
        {!waiting && <span className="day-snippet trunc">{msg?.text || i.summary}</span>}
      </span>
      {waiting &&
        (i.response ? (
          <Tag tone="teal">返信あり</Tag>
        ) : (
          i.follow_up && (
            <Tag tone="orange">
              {i.follow_up.startsWith(today) ? '今日 ' + i.follow_up.slice(11) : due(i.follow_up)}
            </Tag>
          )
        ))}
    </button>
  )
}
function TodayTask({ task: t }: { task: Task }) {
  const { go, today, current, run, notify, working } = useApp()
  const late = t.due.length === 10 ? t.due < today : t.due < current
  async function complete() {
    if (
      (await run({ op: 'task', action: 'done', id: t.id, done: true, expected_done: false })) !== undefined
    ) {
      notify('「' + (t.title.length > 25 ? t.title.slice(0, 25) + '…' : t.title) + '」を完了しました', () => {
        void run(
          { op: 'task', action: 'done', id: t.id, done: false, expected_done: true },
          '進行中に戻しました',
        )
      })
    }
  }
  return (
    <div className="day-todo c">
      <IconBtn title={'完了にする　' + t.title} disabled={working} onClick={complete}>
        <Circle size={20} />
        <CircleCheckBig size={20} />
      </IconBtn>
      <button className="c fill" onClick={() => go('tasks', t.id)}>
        <span className="fill">
          <b className="trunc">{t.title}</b>
          <span className="day-meta c">
            {t.group && (
              <>
                <Dot name={t.group} />
                <span className="trunc">{t.group}</span>
              </>
            )}
            {t.steps.length > 0 && (
              <span>
                {t.steps.filter((s) => s.done).length} / {t.steps.length} 完了
              </span>
            )}
            {!t.steps.length && !t.group && <span className="trunc">{t.requester || '自分の TODO'}</span>}
          </span>
        </span>
        <span className={'time-label c ' + (late ? 'overdue' : '')}>
          <CalendarClock size={14} />
          {late ? '期限超過　' : ''}
          {t.due.startsWith(today) ? t.due.slice(11) || '今日' : due(t.due)}
        </span>
      </button>
    </div>
  )
}
export function Today({ group, reset }: { group: string; reset: () => void }) {
  const { state, working, today, go, open, importFile, sync } = useApp()
  const { w } = state
  const sources = w.sources.filter((s) => !group || s.group === group)
  const sourceIds = new Set(sources.map((s) => s.id))
  const match = (source: string) => !group || sourceIds.has(source)
  const items = w.items.filter((i) => match(i.source) && liveItem(i))
  const replies = items
    .filter((i) => i.kind !== 'waiting')
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.created - a.created)
  const waiting = items
    .filter((i) => i.kind === 'waiting' && (i.response || (i.follow_up && i.follow_up.slice(0, 10) <= today)))
    .sort((a, b) => Number(!!b.response) - Number(!!a.response) || a.follow_up.localeCompare(b.follow_up))
  const tasks = w.tasks
    .filter((t) => !t.done && (!group || t.group === group) && t.due && t.due.slice(0, 10) <= today)
    .sort((a, b) =>
      (a.due.length === 10 ? a.due + 'T24' : a.due).localeCompare(
        b.due.length === 10 ? b.due + 'T24' : b.due,
      ),
    )
  const notes = w.notes
    .filter((n) => match(n.source))
    .sort((a, b) => b.started.localeCompare(a.started) || b.revision - a.revision)
  const meetings = new Set<string>()
  const recent = notes.filter((n) => {
    const key = JSON.stringify([n.title, n.started, n.source])
    if (meetings.has(key)) return false
    meetings.add(key)
    return true
  })
  const changes = sources.filter((s) => s.messages.some((m) => m.review))
  const count = changes.reduce((sum, s) => sum + s.messages.filter((m) => m.review).length, 0)
  const candidates = state.candidates.filter((c) => !c.hidden && (!group || group === c.group))
  const unknown = w.deliveries.filter((d) => d.state === 'unknown')
  const issues = w.sources.filter(sourceIssue)
  const date = new Date(today + 'T00:00:00Z').toLocaleDateString('ja-JP', {
    month: 'long',
    day: 'numeric',
    weekday: 'short',
    timeZone: 'UTC',
  })
  const canSync = state.demo || w.sources.some((s) => s.enabled) || !!w.config.watch_dir
  return (
    <section className="day-scroll" aria-label="今日の確認">
      <div className="day-main">
        <div className="day-top c wrap">
          <h1>今日</h1>
          <time dateTime={today}>{date}</time>
          {group && (
            <button className="tag purple" onClick={reset}>
              <Dot name={group} />
              {group}
              <X size={14} />
            </button>
          )}
          <div className="push c">
            {w.last_sync > 0 && <span className="day-last">最終確認　{stamp(w.last_sync)}</span>}
            <Button disabled={working} onClick={() => (canSync ? sync() : open({ kind: 'sources' }))}>
              <RefreshCw className={working ? 'spin' : ''} size={15} />
              {canSync ? '今すぐ同期' : '会話を登録'}
            </Button>
          </div>
        </div>
        {!!unknown.length && (
          <button className="day-alert c" onClick={() => open({ kind: 'history' })}>
            <AlertTriangle size={17} />
            送信結果が不明な操作が {unknown.length} 件あります。履歴で確認してください。
            <ChevronRight className="push" size={16} />
          </button>
        )}
        {!!(issues.length || w.last_error) && (
          <button
            className="day-alert c"
            onClick={() => open({ kind: issues.length ? 'sources' : 'notice' })}
          >
            <AlertTriangle size={17} />
            {issues.length
              ? issues.length + ' 件の会話で取得状況の確認が必要です。'
              : '前回の取得・解析に問題がありました。'}
            <ChevronRight className="push" size={16} />
          </button>
        )}
        <div className="day-grid">
          <button className="day-shortcut c" onClick={() => open({ kind: 'notice', recent: true, group })}>
            <span className="shortcut-icon">
              <MessagesSquare size={22} />
            </span>
            <span className="fill">
              <span className="c">
                <b>未確認の発言</b>
                <strong>{count}</strong>
              </span>
              <span className="trunc">
                {count ? changes.length + ' 件の会話で新着・編集を確認' : '未確認の発言はありません'}
              </span>
            </span>
            <ChevronRight size={18} />
          </button>
          <button className="day-shortcut c mint" onClick={() => open({ kind: 'candidates', group })}>
            <span className="shortcut-icon">
              <ListPlus size={24} />
            </span>
            <span className="fill">
              <span className="c">
                <b>TODO 候補</b>
                <strong>{candidates.length}</strong>
              </span>
              <span className="trunc">会話と議事録から選んでまとめて登録</span>
            </span>
            <ChevronRight size={18} />
          </button>
          <div className="day-column">
            <Panel title="要返信" count={replies.length} icon={<Inbox size={19} />} show={() => go('inbox')}>
              {replies.slice(0, 3).map((i) => (
                <Conversation item={i} key={i.id} />
              ))}
              {!replies.length && <Empty>未対応の項目はありません</Empty>}
            </Panel>
            <Panel title="相手待ち" icon={<Hourglass size={18} />} show={() => go('waiting')}>
              {waiting.slice(0, 3).map((i) => (
                <Conversation item={i} key={i.id} />
              ))}
              {!waiting.length && <Empty>返信や今日までの確認予定はありません</Empty>}
            </Panel>
          </div>
          <div className="day-column">
            <Panel
              title="今日までの TODO"
              count={tasks.length}
              icon={<CircleCheckBig size={18} />}
              show={() => go('tasks', undefined, 1)}
              action={
                <IconBtn title="今日の TODO を追加" onClick={() => open({ kind: 'task', day: today, group })}>
                  <Plus size={18} />
                </IconBtn>
              }
            >
              {tasks.slice(0, 4).map((t) => (
                <TodayTask task={t} key={t.id} />
              ))}
              {!tasks.length && <Empty>今日までの未完了 TODO はありません</Empty>}
            </Panel>
            <Panel
              title="最近の議事録"
              icon={<FileText size={18} />}
              show={() => go('notes')}
              action={
                <IconBtn title="文字起こしを取り込む" onClick={importFile}>
                  <Upload size={16} />
                </IconBtn>
              }
            >
              {recent.slice(0, 3).map((n) => (
                <button key={n.id} className="day-row c day-note" onClick={() => go('notes', n.id)}>
                  <span className="blockicon purple">
                    <FileText size={18} />
                  </span>
                  <span className="fill">
                    <b className="trunc">
                      {n.title}
                      {n.revision > 1 ? ' ・第' + n.revision + '版' : ''}
                    </b>
                    <span className="day-meta c">
                      {n.started.startsWith(today) ? '今日 ' + n.started.slice(11, 16) : dateTime(n.started)}
                      {!n.edited && <span>アクション {n.actions.length} 件</span>}
                    </span>
                  </span>
                  {n.path && <Tag tone="teal">保存済み</Tag>}
                  <ChevronRight size={16} />
                </button>
              ))}
              {!recent.length && (
                <div className="day-empty">
                  <button className="link" onClick={importFile}>
                    <Upload size={15} />
                    文字起こしを取り込む
                  </button>
                </div>
              )}
            </Panel>
          </div>
        </div>
      </div>
    </section>
  )
}
