import { useState, type ReactNode } from 'react'
import { ArrowRight, Check, CheckCircle2, Clock3 } from 'lucide-react'
import {
  type Dialog,
  type ReviewPosition,
  type Delivery,
  sourceOf,
  operation,
  stamp,
  dateTime,
  due,
  liveItem,
  useApp,
  sourceIssue,
} from './domain'
import { Button, Modal, Tag, Warn, Blank } from './ui'
import { Approval, EditNote, ImportForm, ShareForm, SnoozeForm, TaskForm } from './Forms'
import { Inspect, Messages, SearchDialog, Sources } from './Conversations'
import { Candidates, FromMessage } from './TaskActions'
import { Diagnostics } from './ReadTest'
import { Settings } from './Settings'

function DeliveryEntry({ d }: { d: Delivery }) {
  const { state, run, teams, open } = useApp()
  const w = state.w
  const s = sourceOf(w, d.source)
  const item = w.items.find((i) => i.id === d.item)
  const note = w.notes.find((n) => n.id === d.item)
  const confirm = (sent: boolean) =>
    open({
      kind: 'confirm',
      title: '送信結果を記録',
      body: sent
        ? 'Teams への反映を確認したものとして記録します。'
        : '反映されていないことを記録します。再送はしません。投稿する場合はあらためて内容の確認と承認が必要です。',
      action: sent ? '反映を確認済み' : '未反映を確認済み',
      run: async () => {
        if ((await run({ op: 'resolve', id: d.id, sent })) !== undefined) open({ kind: 'history' })
      },
    })
  return (
    <div className="history-line">
      <div className="c between">
        <b>
          {operation(d.mode)}　{s?.identity.title}
        </b>
        <time>{stamp(d.ts)}</time>
      </div>
      <p>{item?.title || note?.title}</p>
      <small>{d.reason}</small>
      {d.state === 'unknown' && (
        <>
          <div className="notebox">
            {d.mode === 'like'
              ? '👍 いいね'
              : d.pending_text || item?.draft || '会議チャットを確認してください。'}
          </div>
          <div className="c wrap">
            <Button onClick={() => teams(d.source, item?.message)}>Teams を開く</Button>
            <Button onClick={() => confirm(true)}>反映済み</Button>
            <Button onClick={() => confirm(false)}>未反映</Button>
          </div>
        </>
      )}
    </div>
  )
}
function History() {
  const { state } = useApp()
  const [limit, set] = useState(40)
  const w = state.w
  const unknown = w.deliveries.filter((d) => d.state === 'unknown')
  return (
    <>
      {unknown.length > 0 && (
        <>
          <Warn>送信結果が不明な操作があります。Teams の履歴を確認してください。</Warn>
          {unknown.map((d) => (
            <DeliveryEntry d={d} key={d.id} />
          ))}
        </>
      )}
      {w.deliveries.length > unknown.length && (
        <details>
          <summary>投稿・リアクションの履歴</summary>
          {w.deliveries
            .filter((d) => d.state !== 'unknown')
            .map((d) => (
              <DeliveryEntry d={d} key={d.id} />
            ))}
        </details>
      )}
      {w.audit.slice(0, limit).map((a, i) => (
        <div className="history-line" key={i}>
          <div className="c between">
            <b>{a.action}</b>
            <time>{stamp(a.ts)}</time>
          </div>
          <small>{a.result}</small>
        </div>
      ))}
      {!w.audit.length && <Blank icon={<Clock3 />}>実行履歴はまだありません。</Blank>}
      {w.audit.length > limit && (
        <button className="link extra" onClick={() => set(limit + 50)}>
          さらに表示
        </button>
      )}
    </>
  )
}
function RecentChanges({
  filter = '',
  group = '',
  resume,
}: {
  filter?: string
  group?: string
  resume?: ReviewPosition
}) {
  const { state, open, go, run, notify, working } = useApp()
  const { w } = state
  // Keep the revision list stable while the user reviews it. Edits and newly
  // arriving messages get fresh tokens and require an explicit refresh.
  const versions = () =>
    new Set(w.sources.flatMap((s) => s.messages.filter((m) => m.review).map((m) => m.review)))
  const [snapshot, setSnapshot] = useState(() => resume?.snapshot ?? versions())
  const [category, setCategory] = useState(resume?.category ?? '')
  const [chat, setChat] = useState(filter)
  const [limit, setLimit] = useState(resume?.limit ?? 25)
  const items = new Map(
    w.items.filter((i) => !i.stale && i.via !== 'manual').map((i) => [i.source + '|' + i.message, i]),
  )
  const sources = w.sources.filter((s) => !group || s.group === group)
  const changes = sources
    .flatMap((source) =>
      source.messages
        .filter((m) => m.review && snapshot.has(m.review))
        .map((m) => {
          const item = items.get(source.id + '|' + m.id)
          const kind = item
            ? item.kind === 'check'
              ? '要確認'
              : '依頼・質問'
            : /決定|確定|合意|採用します/.test(m.text) && !/未定|保留|検討|未決|提案|[？?]/.test(m.text)
              ? '決定の候補'
              : 'その他'
          return { source, m, item, kind }
        })
        .reverse(),
    )
    .sort((a, b) => Number(!!b.item?.urgent) - Number(!!a.item?.urgent) || b.m.changed - a.m.changed)
  const options = sources.filter((s) => s.messages.some((m) => m.review && snapshot.has(m.review)))
  const selectedChat = options.some((s) => s.id === chat) ? chat : ''
  const scoped = changes.filter((x) => !selectedChat || x.source.id === selectedChat)
  const categories = [...new Set(scoped.map((x) => x.kind))]
  const selectedKind = categories.includes(category) ? category : ''
  const rows = scoped.filter((x) => !selectedKind || selectedKind === x.kind)
  const shown = rows.slice(0, limit)
  async function review(versions: string[]) {
    const result = await run<{ count: number }>({ op: 'review', versions })
    if (result) notify(result.count + ' 件をアプリ内で確認済みにしました')
  }
  const fresh =
    sources.reduce((count, s) => count + s.messages.filter((m) => m.review).length, 0) - changes.length
  const refresh = fresh > 0 && (
    <div className="notebox c between wrap" role="status">
      新着・編集が {fresh} 件あります。
      <Button
        onClick={() => {
          setSnapshot(versions())
          setChat('')
          setCategory('')
          setLimit(25)
        }}
      >
        新着を表示
      </Button>
    </div>
  )
  if (!changes.length) return refresh || <Blank icon={<CheckCircle2 />}>未確認の発言はありません。</Blank>
  return (
    <>
      <p className="faint">
        新着と編集された発言が残ります。ここで確認済みにしても、要返信や TODO、Teams
        の既読状態は変わりません。
      </p>
      {refresh}
      {options.length > 1 && (
        <select
          className="chat-filter"
          aria-label="未確認の会話"
          value={selectedChat}
          onChange={(e) => {
            setChat(e.target.value)
            setCategory('')
            setLimit(25)
          }}
        >
          <option value="">すべての会話</option>
          {options.map((s) => (
            <option value={s.id} key={s.id}>
              {s.group && s.group + '　/　'}
              {s.identity.title}
            </option>
          ))}
        </select>
      )}
      <div className="wrap c change-filter">
        {['', ...categories].map((c) => (
          <button
            key={c}
            aria-pressed={selectedKind === c}
            className={'tag ' + (selectedKind === c ? 'purple' : '')}
            onClick={() => {
              setCategory(c)
              setLimit(25)
            }}
          >
            {c || 'すべて'}　{c ? scoped.filter((x) => x.kind === c).length : scoped.length}
          </button>
        ))}
      </div>
      {shown.map(({ source, m, item, kind }) => (
        <div key={m.review} className="review-row c">
          <button
            className="choice fill"
            onClick={() =>
              item
                ? go(item.kind === 'waiting' ? 'waiting' : 'inbox', item.id)
                : open({ kind: 'messages', source: source.id, message: m.id })
            }
          >
            <span className="fill">
              <span className="wrap c review-meta">
                <Tag tone={item?.urgent ? 'red' : kind === '決定の候補' ? 'teal' : item ? 'blue' : ''}>
                  {kind}
                </Tag>
                <b>{m.author || '投稿者不明'}</b>
                <span>{source.identity.title}</span>
                <time>{m.time ? dateTime(m.time) : stamp(m.changed) + ' 取得'}</time>
              </span>
              <span className="review-text">{m.text}</span>
            </span>
            <ArrowRight size={15} />
          </button>
          <div className="review-tools">
            <FromMessage
              source={source}
              message={m}
              back={{
                kind: 'notice',
                recent: true,
                chat: selectedChat,
                group,
                resume: { snapshot, category: selectedKind, limit },
              }}
            />
            <Button disabled={working} onClick={() => review([m.review])}>
              <Check size={15} />
              確認済み
            </Button>
          </div>
        </div>
      ))}
      {rows.length > limit && (
        <button className="link extra" onClick={() => setLimit(limit + 25)}>
          さらに表示
        </button>
      )}
      {shown.length > 1 && (
        <div className="modalfoot">
          <Button disabled={working} onClick={() => review(shown.map((r) => r.m.review))}>
            <CheckCircle2 size={16} />
            表示中の {shown.length} 件を確認済みにする
          </Button>
        </div>
      )}
    </>
  )
}
function Notice({
  initial = false,
  chat,
  group,
  resume,
}: {
  initial?: boolean
  chat?: string
  group?: string
  resume?: ReviewPosition
}) {
  const [recent, setRecent] = useState(initial)
  const { state, today, open, go } = useApp()
  const { w } = state
  const focus = w.items.filter(
    (i) =>
      liveItem(i) &&
      (i.urgent ||
        (i.kind === 'waiting' && (i.response || (i.follow_up && i.follow_up.slice(0, 10) <= today)))),
  )
  const dueSoon = w.tasks.filter((t) => !t.done && t.due && t.due.slice(0, 10) <= today)
  const sources = w.sources.filter(sourceIssue)
  const unknown = w.deliveries.filter((d) => d.state === 'unknown')
  return (
    <>
      <div className="tabs notice-tabs">
        <button className={!recent ? 'active' : ''} onClick={() => setRecent(false)}>
          優先・期限・要確認
        </button>
        <button className={recent ? 'active' : ''} onClick={() => setRecent(true)}>
          未確認の発言　
          {group
            ? w.sources
                .filter((s) => s.group === group)
                .reduce((count, s) => count + s.messages.filter((m) => m.review).length, 0)
            : state.review_count}
        </button>
      </div>
      {recent ? (
        <>
          {group && <p className="extra faint">対象チーム　{group}</p>}
          <RecentChanges filter={chat} group={group} resume={resume} />
        </>
      ) : (
        <>
          {w.last_error && <Warn>{w.last_error}</Warn>}
          {unknown.length > 0 && (
            <button className="choice" onClick={() => open({ kind: 'history' })}>
              <Tag tone="red">要確認</Tag>不明な送信結果 {unknown.length} 件<ArrowRight size={16} />
            </button>
          )}
          {sources.map((s) => (
            <button className="choice" key={s.id} onClick={() => open({ kind: 'sources', id: s.id })}>
              <Tag tone="orange">取得状況</Tag>
              <span className="fill">
                {s.identity.title}
                <small>{s.reason}</small>
              </span>
            </button>
          ))}
          {focus.map((i) => (
            <button
              className="choice"
              key={i.id}
              onClick={() => go(i.kind === 'waiting' ? 'waiting' : 'inbox', i.id)}
            >
              <Tag tone="purple">{i.kind === 'waiting' ? '相手待ち' : '優先'}</Tag>
              {i.title}
            </button>
          ))}
          {dueSoon.map((t) => (
            <button className="choice" key={t.id} onClick={() => go('tasks', t.id)}>
              <Tag tone="red">{due(t.due)}</Tag>
              {t.title}
            </button>
          ))}
          {!(w.last_error || sources.length || unknown.length || focus.length || dueSoon.length) && (
            <Blank icon={<CheckCircle2 />}>新しいお知らせはありません。</Blank>
          )}
        </>
      )}
    </>
  )
}
function Demo() {
  const { state, go, run, working } = useApp()
  return (
    <>
      <p>
        {state.demo
          ? 'サンプルでの変更を破棄し、元のデータと設定に戻ります。'
          : 'サンプルは架空の会話、TODO、議事録で動きます。サンプルを終了するまで、実データの自動確認は停止します。'}
      </p>
      <div className="notebox">
        サンプルでは Teams への投稿や AI API
        の呼び出しを行いません。取り込んだ議事録はサンプル終了時に破棄します。
      </div>
      <div className="modalfoot">
        <Button
          primary
          disabled={working}
          onClick={async () => {
            if ((await run({ op: 'demo', enabled: !state.demo })) !== undefined)
              go(state.demo ? 'inbox' : 'today')
          }}
        >
          {state.demo ? 'サンプルを終了' : 'サンプルを開始'}
        </Button>
      </div>
    </>
  )
}

function Help() {
  const { state, open } = useApp()
  return (
    <div className="help">
      <h3>今日の確認</h3>
      <p>
        「今日」で優先する会話と期限を確認できます。未確認の発言からも TODO を追加できます。自分の作業は「TODO
        候補」で選んで一括登録できます。
      </p>
      <p>
        Ctrl + 1〜5 で左の画面を切り替えます。Ctrl + K で検索、Ctrl + N で TODO を登録できます。返信案は Ctrl
        + S で下書きを保存できます。
      </p>
      <h3>1　本人情報を設定</h3>
      <p>
        Teams の表示名と呼び名を登録します。{state.lab ? '試験環境では「鈴木 遥」を指定します。' : ''}社内 AI
        は任意です。
      </p>
      <h3>2　必要な会話だけを登録</h3>
      <p>
        「Teams
        を開く」でサインインし、会話を選んで「読み取りテスト」を試します。取り込む場合は「表示中の会話を登録」を押します。分割表示では、登録した会話の表示範囲を自動で確認します。未読の会話は自動で開きません。
      </p>
      <h3>3　依頼と約束を確認</h3>
      <p>
        発言と返信案を確認し、必要な作業を TODO
        に登録します。投稿は初期設定でオフです。有効にしても承認前に送信することはありません。
      </p>
      <h3>4　文字起こしを取り込む</h3>
      <p>
        「議事録」から VTT、DOCX、TXT
        を取り込めます。専用フォルダーからの取り込みや、会議の「まとめ」からの取得も設定できます。
      </p>
      <div className="notebox">
        Teams
        の表示や社内ポリシーによって取得できない場合があります。取得結果は「確認する会話」で確認できます。ウィンドウを閉じるとトレイに常駐します。
      </div>
      <div className="modalfoot">
        <Button onClick={() => open({ kind: 'demo' })}>
          {state.demo ? 'サンプルを終了' : 'サンプルを試す'}
        </Button>
        <Button primary onClick={() => open({ kind: 'settings' })}>
          設定
        </Button>
      </div>
    </div>
  )
}
export function Dialogs({ error, busy, toast }: { error: string; busy: boolean; toast: string }) {
  const { modal, open, run, teams } = useApp()
  if (!modal) return null
  const d = modal
  const titles: Record<Dialog['kind'], string> = {
    settings: '設定',
    sources: '確認する会話',
    inspect: '登録内容の確認',
    diagnose: '読み取りテストの結果',
    messages: '会話の原文',
    history: '実行履歴',
    search: '検索',
    notice: 'お知らせ',
    demo: 'サンプルモード',
    menu: 'メニュー',
    help: 'Teams Assist の使い方',
    task: 'TODO を登録',
    candidates: 'TODO 候補',
    snooze: '保留・確認予定',
    share: '議事録の共有文',
    editNote: 'Markdown を編集',
    approve: '投稿の最終確認',
    import: '文字起こしを取り込む',
    confirm: '確認',
  }
  const title = d.kind === 'confirm' ? d.title : d.kind === 'task' && d.task ? 'TODO を編集' : titles[d.kind]
  const close = async () => {
    if (busy) return
    if (d.kind === 'inspect' || d.kind === 'diagnose') {
      await teams()
      return
    }
    if (d.kind === 'task' && d.back) {
      open(d.back)
      return
    }
    if (d.kind === 'approve' || d.kind === 'import') await run({ op: 'discard' })
    open(null)
  }
  const body = (): ReactNode => {
    switch (d.kind) {
      case 'settings':
        return <Settings initial={d.tab} />
      case 'sources':
        return <Sources id={d.id} />
      case 'messages':
        return <Messages source={d.source} message={d.message} initialQuery={d.query} />
      case 'diagnose':
        return <Diagnostics counts={d.counts} />
      case 'inspect':
        return <Inspect info={d.info} />
      case 'history':
        return <History />
      case 'search':
        return <SearchDialog />
      case 'notice':
        return <Notice initial={d.recent} chat={d.chat} group={d.group} resume={d.resume} />
      case 'help':
        return <Help />
      case 'demo':
        return <Demo />
      case 'task':
        return <TaskForm {...d} />
      case 'candidates':
        return <Candidates group={d.group} />
      case 'snooze':
        return <SnoozeForm item={d.item} />
      case 'share':
        return <ShareForm note={d.note} />
      case 'editNote':
        return <EditNote note={d.note} />
      case 'approve':
        return <Approval ticket={d.ticket} />
      case 'import':
        return <ImportForm info={d.info} />
      case 'menu':
        return (['settings', 'sources', 'search', 'notice', 'history', 'demo', 'help'] as const).map(
          (kind) => (
            <button key={kind} className="choice" onClick={() => open({ kind })}>
              {titles[kind]}
            </button>
          ),
        )
      case 'confirm':
        return (
          <>
            <p>{d.body}</p>
            <div className="modalfoot">
              <Button disabled={busy} onClick={close}>
                キャンセル
              </Button>
              <Button primary disabled={busy} onClick={d.run}>
                {d.action}
              </Button>
            </div>
          </>
        )
    }
  }
  return (
    <Modal
      key={d.kind}
      scroll={'scroll' in d ? d.scroll : undefined}
      title={title}
      wide={[
        'settings',
        'messages',
        'editNote',
        'history',
        'search',
        'sources',
        'approve',
        'notice',
        'candidates',
      ].includes(d.kind)}
      close={close}
      busy={busy}
      error={error}
    >
      {body()}
      {toast && (
        <div className="toast-inline c" role="status">
          <Check size={16} />
          {toast}
        </div>
      )}
    </Modal>
  )
}
