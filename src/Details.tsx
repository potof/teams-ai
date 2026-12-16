import { useState } from 'react'
import {
  ArrowRight,
  CalendarClock,
  Check,
  ChevronRight,
  CircleCheckBig,
  Clock3,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  History,
  Hourglass,
  ListTodo,
  MessageSquareText,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  ThumbsUp,
  Trash2,
} from 'lucide-react'
import {
  dateTime,
  due,
  messageOf,
  mine,
  accepted,
  now,
  sourceIssue,
  sourceOf,
  stamp,
  statuses,
  type Item,
  type Note,
  type Task,
  useApp,
  via,
} from './domain'
import { Avatar, Button, Dot, IconBtn, Mark, Msg, Related, SectionTop, Tabs, Tag, Warn } from './ui'

function CopyText({ text }: { text: string }) {
  const { notify } = useApp()
  return (
    <IconBtn
      title="コピー"
      onClick={() =>
        navigator.clipboard
          .writeText(text)
          .then(() => notify('コピーしました'))
          .catch(() => notify('コピーできませんでした。本文を選択してください。'))
      }
    >
      <Copy size={16} />
    </IconBtn>
  )
}
function Path({ id, mark }: { id: string; mark: string }) {
  const { state } = useApp()
  const s = sourceOf(state.w, id)
  return (
    <>
      {s?.group && (
        <>
          <Dot name={s.group} />
          <span className="trunc">{s.group}</span>
          <ChevronRight size={13} />
        </>
      )}
      {s && <span className="trunc">{s.identity.title}</span>}
      <span className="mark">{mark}</span>
    </>
  )
}
function Timeline({ item }: { item: Item }) {
  const { state, open } = useApp()
  const msg = messageOf(state.w, item)
  const hours = Math.floor((now() - item.created) / 3600)
  const since = hours >= 24 ? Math.floor(hours / 24) + '日' : hours >= 1 ? hours + '時間' : '1時間未満'
  return (
    <div className="waitinfo">
      <div className="between c">
        <h3>確認のタイミング</h3>
        <button className="link" onClick={() => open({ kind: 'snooze', item })}>
          <CalendarClock size={15} />
          確認予定を変更
        </button>
      </div>
      <div className="timeline">
        <div>
          <span className="ticon">
            <Check size={14} />
          </span>
          <b>依頼済み</b>
          <small>{msg ? dateTime(msg.time) : stamp(item.created)}</small>
        </div>
        <div>
          <span className="ticon mid">
            <Hourglass size={14} />
          </span>
          <b>{item.response ? '返信あり' : '回答待ち'}</b>
          <small>検出から {since}</small>
        </div>
        <div>
          <span className="ticon hit">
            <Clock3 size={14} />
          </span>
          <b>次の確認</b>
          <small>{item.follow_up ? due(item.follow_up) : '未設定'}</small>
        </div>
      </div>
    </div>
  )
}
export function ItemDetail({
  item,
  text,
  setText,
}: {
  item: Item
  text: string
  setText: (s: string) => void
}) {
  const { state, open, go, working, run, sync, teams, prepare, notify } = useApp()
  const [more, setMore] = useState(false)
  const { w } = state
  const source = sourceOf(w, item.source)
  const messages = source?.messages || []
  const focus = messages.findIndex((m) => m.id === item.message && !item.stale)
  const target = messages[focus]
  const related = w.tasks.filter((t) => t.origins.includes(item.id))
  const wait = item.kind === 'waiting'
  const ready = source?.enabled && !sourceIssue(source) && target?.stable
  const canPost = w.config.allow_posting && ready
  const candidate = item.suggestions[0]
  const op = (action: string) => run({ op: 'item', action, id: item.id }, '項目を更新しました')
  const newTask = () => open({ kind: 'task', origin: item.id, suggestion: candidate })
  const earlier = focus > 2 || messages.length > focus + 3
  const include = messages.slice(Math.max(0, focus - 2), focus + 3)
  const status = item.status
  const showReply = status === 'open'
  const saveDraft = () => run({ op: 'item', action: 'draft', id: item.id, text }, '下書きを保存しました')
  return (
    <>
      <SectionTop
        path={<Path id={item.source} mark={wait ? '相手待ち' : item.tag} />}
        title={item.title}
        actions={
          <Button onClick={() => teams(item.source, item.message)}>
            <ExternalLink size={15} />
            {state.demo ? '原文を開く' : 'Teams で開く'}
          </Button>
        }
      />
      <div className="content">
        {status === 'unknown' && (
          <Warn>
            反映を確認できていません。自動再送はしません。{' '}
            <button className="link" onClick={() => open({ kind: 'history' })}>
              履歴から確認
            </button>
          </Warn>
        )}
        {item.stale ? (
          <Warn>原文が編集されたか、保持期間を過ぎました。元の会話を確認してください。</Warn>
        ) : (
          source &&
          sourceIssue(source) && (
            <Warn>
              {source.reason}{' '}
              <button className="link" onClick={() => sync(source.id)}>
                再取得
              </button>
            </Warn>
          )
        )}
        {item.response && (
          <Warn>
            その後の発言があります。
            <button
              className="link"
              onClick={() => open({ kind: 'messages', source: item.source, message: item.response })}
            >
              後続の発言を確認
            </button>
          </Warn>
        )}
        <section className="summary">
          <h3 className="c">
            <Sparkles size={17} />
            {wait
              ? '依頼の内容'
              : item.via === 'manual'
                ? 'メッセージ'
                : item.via === 'local'
                  ? '依頼の抜粋'
                  : 'AI の要約'}
            {item.urgent && <Tag tone="red">優先</Tag>}
            <small className="push">{via(item.via)}</small>
          </h3>
          <p>{item.summary || target?.text}</p>
          {related.map((t) => (
            <button className="lineaction" key={t.id} onClick={() => go('tasks', t.id)}>
              <ListTodo size={16} />
              <b>関連 TODO</b>
              <span className="trunc">{t.title}</span>
              <Tag tone={t.done ? 'teal' : 'purple'}>{t.done ? '完了' : due(t.due)}</Tag>
              <ChevronRight className="push" size={15} />
            </button>
          ))}
          {item.suggestions
            .filter((s) => !related.some((t) => accepted(t, item.id, s.title)))
            .map((s, i) => (
              <button
                key={i}
                className="lineaction"
                onClick={() => open({ kind: 'task', origin: item.id, suggestion: s })}
              >
                <Plus size={16} />
                <b>TODO に追加</b>
                <span className="trunc">{s.title}</span>
                {s.due && <Tag>{due(s.due)}</Tag>}
                <ChevronRight size={15} className="push" />
              </button>
            ))}
          {!item.suggestions.length && !related.length && !wait && (
            <button className="lineaction" onClick={newTask}>
              <Plus size={15} />
              TODO に追加
            </button>
          )}
        </section>
        {target && (
          <section className="conversation">
            <div className="section c between">
              <span className="c">
                <MessageSquareText size={16} />
                {wait ? '自分が送った依頼' : '会話の原文'}
              </span>
              <button
                className="link quiet"
                onClick={() => open({ kind: 'messages', source: item.source, message: item.message })}
              >
                前後の会話を見る
                <ChevronRight size={15} />
              </button>
            </div>
            <div className="daysep c">{dateTime(target.time, true).slice(0, 10)}</div>
            {include.map((m) => (
              <Msg key={m.id} m={m} focus={m.id === item.message} />
            ))}
            {earlier && (
              <button
                className="link extra"
                onClick={() => open({ kind: 'messages', source: item.source, message: item.message })}
              >
                取得済みの {messages.length} 件を表示
              </button>
            )}
          </section>
        )}
        {wait && <Timeline item={item} />}
      </div>
      {showReply ? (
        <div className="draftzone">
          <div className="composer">
            <div className="c between">
              <h3 className="c">
                <Pencil size={16} />
                {wait ? '確認メッセージ案' : '返信案'}
              </h3>
              <div className="c">
                {text !== item.draft ? (
                  <button
                    className="link"
                    disabled={working}
                    aria-keyshortcuts="Control+s"
                    title="Ctrl + S"
                    onClick={saveDraft}
                  >
                    <Save size={14} />
                    下書きを保存
                  </button>
                ) : (
                  <span className="hint faint">{item.draft_edited ? '保存済み' : '編集できます'}</span>
                )}
                <CopyText text={text} />
              </div>
            </div>
            <textarea
              maxLength={4000}
              aria-label="返信案"
              placeholder="返信する内容を入力"
              rows={2}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (!e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                  e.preventDefault()
                  if (!working && item.draft !== text) void saveDraft()
                }
              }}
            />
            <div className="c between tools">
              <div className="c">
                <button className="link quiet" onClick={() => open({ kind: 'snooze', item })}>
                  <Clock3 size={15} />
                  {wait ? '確認予定' : '保留'}
                </button>
                <button className="link quiet" onClick={() => op('done')}>
                  <Check size={16} />
                  対応済み
                </button>
                <IconBtn title="その他の操作" aria-expanded={more} onClick={() => setMore(!more)}>
                  <MoreHorizontal size={19} />
                </IconBtn>
              </div>
              <div className="c">
                {target && !target.mine && (
                  <Button
                    primary={item.like_suggested}
                    title="いいねの宛先を確認"
                    disabled={working || !canPost}
                    onClick={() => prepare({ mode: 'like', id: item.id })}
                  >
                    <ThumbsUp size={15} />
                    {item.like_suggested ? 'いいね候補' : 'いいね'}
                  </Button>
                )}
                <Button
                  primary
                  disabled={working || !canPost || !text.trim()}
                  onClick={() => prepare({ mode: 'reply', id: item.id, text })}
                >
                  <Send size={15} />
                  送信内容を確認
                </Button>
              </div>
            </div>
            {more && (
              <div className="c extra split-actions">
                <button className="link" onClick={newTask}>
                  TODO に追加
                </button>
                <button className="link" onClick={() => op('ignored')}>
                  対応不要
                </button>
                {!state.demo && (
                  <button
                    className="link"
                    onClick={async () => {
                      if ((await run({ op: 'analyze', id: item.source })) !== undefined)
                        notify('この会話を再解析しました。保存した下書きは保持しています。')
                    }}
                  >
                    <RefreshCw size={14} />
                    会話を再解析
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="c disclaimer">
            <ShieldCheck size={14} />
            {state.demo ? (
              'サンプルのため実際には送信されません'
            ) : !w.config.allow_posting ? (
              <>
                <span>投稿はオフです。</span>
                <button className="link" onClick={() => open({ kind: 'settings', tab: 1 })}>
                  設定を確認
                </button>
              </>
            ) : !ready ? (
              '宛先または原文を確認できないため投稿できません'
            ) : (
              '承認するまで Teams に入力・送信しません'
            )}
          </div>
        </div>
      ) : (
        <footer className="footer c between">
          <Tag>{statuses[status]}</Tag>
          {status === 'held' && (
            <span>{item.snooze_until ? stamp(item.snooze_until) + ' に再表示' : '期限なし'}</span>
          )}
          {!['sending', 'unknown'].includes(status) && (
            <Button onClick={() => op('open')}>未対応に戻す</Button>
          )}
        </footer>
      )}
    </>
  )
}

export function TaskDetail({ task: t }: { task: Task }) {
  const { state, today, open, run, go, working } = useApp()
  const { w } = state
  const count = t.steps.filter((s) => s.done).length
  const edit = () => open({ kind: 'task', task: t })
  const command = (action: string, args = {}) => run({ op: 'task', id: t.id, action, ...args })
  const [history, setHistory] = useState(false)
  return (
    <>
      <SectionTop
        title={t.title}
        path={
          <>
            <Dot name={t.group} />
            <span className="trunc">{t.group || '個人'}</span>
            <ChevronRight size={14} />
            自分の TODO
          </>
        }
        actions={
          <Button onClick={edit}>
            <Pencil size={15} />
            編集
          </Button>
        }
      />
      <div className="content">
        <div className="props">
          <div className="prop">ステータス</div>
          <div>
            <Tag tone={t.done ? 'teal' : 'purple'}>{t.done ? '完了' : '進行中'}</Tag>
          </div>
          <div className="prop">期限</div>
          <div className="c">
            <CalendarClock size={17} color="#777e98" />
            {t.due ? dateTime(t.due, true) : '期限なし'}
            {!t.done && t.due && t.due.slice(0, 10) <= today && (
              <Tag tone="red">{t.due.slice(0, 10) === today ? '今日' : '期限超過'}</Tag>
            )}
            <button className="link" onClick={edit}>
              変更
            </button>
          </div>
          <div className="prop">依頼者</div>
          <div className="c">
            {t.requester && <Avatar name={t.requester} size={25} />}
            {t.requester || '未設定'}
          </div>
          <div className="prop">担当</div>
          <div className="c">
            <Avatar name={w.config.user} size={25} />
            {w.config.user || '自分'}
          </div>
        </div>
        {t.memo && (
          <section className="summary">
            <h3>メモ</h3>
            <p>{t.memo}</p>
          </section>
        )}
        <div className="group">
          <div className="c between">
            <h3>サブタスク</h3>
            <span className="c">
              <small>
                {count} / {t.steps.length}
              </small>
              <IconBtn title="サブタスクを追加" onClick={edit}>
                <Plus size={17} />
              </IconBtn>
            </span>
          </div>
          {t.steps.length > 0 && (
            <div className="progress">
              <div style={{ width: (100 * count) / t.steps.length + '%' }} />
            </div>
          )}
          {t.steps.map((s, index) => (
            <button
              key={index}
              className="subtask"
              aria-pressed={s.done}
              onClick={() => command('step', { index, done: !s.done })}
            >
              <Mark on={s.done} />
              <span className={s.done ? 'strike' : ''}>{s.title}</span>
            </button>
          ))}
          {!t.steps.length && (
            <button className="link extra" onClick={edit}>
              作業を小さく分ける
            </button>
          )}
        </div>
        <div className="group">
          <h3>関連する会話・議事録</h3>
          {t.origins.map((id) => {
            const it = w.items.find((i) => i.id === id),
              n = w.notes.find((x) => x.id === id)
            if (it)
              return (
                <Related
                  key={id}
                  title={it.title}
                  hint={'会話　' + it.author + '　' + (sourceOf(w, it.source)?.identity.title || '')}
                  icon={<MessageSquareText size={18} />}
                  click={() =>
                    it.via === 'manual' && !it.stale
                      ? open({ kind: 'messages', source: it.source, message: it.message })
                      : go(it.kind === 'waiting' ? 'waiting' : 'inbox', id)
                  }
                />
              )
            if (n)
              return (
                <Related
                  key={id}
                  title={n.title}
                  hint={
                    '議事録　' +
                    dateTime(n.started) +
                    '　' +
                    (n.actions.find((a) => accepted(t, n.id, a.title))?.evidence || '')
                  }
                  icon={<FileText size={18} />}
                  click={() => go('notes', id)}
                />
              )
            return (
              <p key={id} className="faint extra">
                参照元は保持期間外、または解除済みです。
              </p>
            )
          })}
          {!t.origins.length && <p className="faint extra">手動で登録した TODO です。</p>}
        </div>
        {!!t.changes.length && (
          <section className="group">
            <button className="link quiet" onClick={() => setHistory(!history)}>
              <History size={16} />
              変更履歴（{t.changes.length}）
            </button>
            {history &&
              t.changes.map((s, i) => (
                <p className="faint extra" key={i}>
                  {s}
                </p>
              ))}
          </section>
        )}
      </div>
      <footer className="footer c between">
        <IconBtn
          title="TODO を削除"
          onClick={() =>
            open({
              kind: 'confirm',
              title: 'TODO を削除',
              body: '「' + t.title + '」を一覧から削除します。参照元は残ります。',
              action: '削除する',
              run: async () => {
                if ((await command('remove')) !== undefined) open(null)
              },
            })
          }
        >
          <Trash2 size={17} />
        </IconBtn>
        <Button
          primary
          disabled={working}
          onClick={async () => {
            if ((await command('done', { done: !t.done })) !== undefined) go('tasks', t.id, t.done ? 0 : 2)
          }}
        >
          <Check size={17} />
          {t.done ? '進行中に戻す' : '完了にする'}
        </Button>
      </footer>
    </>
  )
}

export function NoteDetail({ note: n }: { note: Note }) {
  const { state, working, run, notify, go, open } = useApp()
  const { w } = state
  const [tab, setTab] = useState(n.edited ? 1 : 0)
  const [quote, setQuote] = useState('')
  const jump = (s: string) => {
    setQuote(s)
    setTab(2)
    window.requestAnimationFrame(() =>
      document.querySelector('.quote.highlight')?.scrollIntoView({ block: 'center' }),
    )
  }
  const cite = (s: string) => (
    <button className="link quiet cite" onClick={() => jump(s)}>
      {s}
    </button>
  )
  async function download() {
    const result = await run<{ saved?: boolean; markdown?: string; name?: string } | null>({
      op: 'export',
      id: n.id,
    })
    if (!result) return
    if (result.markdown) {
      const href = URL.createObjectURL(new Blob([result.markdown], { type: 'text/markdown;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = href
      link.download = result.name || '議事録.md'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(href), 1500)
    }
    notify('Markdown のコピーを保存しました')
  }
  const name = n.path.split(/[\\/]/).pop()
  return (
    <>
      <SectionTop
        title={n.title}
        path={
          <>
            <FileText size={16} />
            議事録
            <ChevronRight size={13} />
            {dateTime(n.started, true)}
            <Tag tone="purple">第{n.revision}版</Tag>
          </>
        }
        actions={
          <Button onClick={download}>
            <Download size={15} />
            Markdown を保存
          </Button>
        }
      >
        <div className="c filename">
          <Tag tone={n.path ? 'teal' : 'purple'}>
            {state.demo ? 'サンプル' : n.path ? '自動保存済み' : '未保存'}
          </Tag>
          <span className="trunc" title={n.path}>
            {name || 'サンプルの議事録'}
          </span>
          {!state.demo && !state.lab && n.path && (
            <IconBtn title="保存先を開く" onClick={() => run({ op: 'directory', kind: 'note', id: n.id })}>
              <FolderOpen size={15} />
            </IconBtn>
          )}
        </div>
      </SectionTop>
      <div className="toolbar c between">
        <Tabs
          choices={['プレビュー', 'Markdown', n.full_transcript ? '文字起こし' : '発言の抜粋']}
          tab={tab}
          set={(n) => {
            setTab(n)
            setQuote('')
          }}
        />
        <CopyText text={n.markdown} />
      </div>
      <article className="md">
        {tab === 0 && !n.edited && (
          <>
            <section className="summary extra">
              <h3 className="c">
                <Sparkles size={17} />
                {n.via === 'local' ? '要点の抜粋' : '会議の要点'}
                <small className="push">{via(n.via)}・下書き</small>
              </h3>
              <p>{n.summary}</p>
            </section>
            <h3 className="c">
              <CircleCheckBig size={18} color="#16826e" />
              決定事項
            </h3>
            {n.decisions.map((p, i) => (
              <p key={i}>
                {p.text} {cite(p.evidence)}
              </p>
            ))}
            {!n.decisions.length && <p className="faint">該当なし</p>}
            <h3 className="c">
              <ListTodo size={18} color="#5854ce" />
              アクション
            </h3>
            {n.actions.map((a, i) => {
              const own = mine(w.config, a.owner)
              const t = w.tasks.find((t) => accepted(t, n.id, a.title))
              return (
                <div className="box" key={i}>
                  <div className="between c">
                    <b>{a.title}</b>
                    {t ? (
                      <button className="link" onClick={() => go('tasks', t.id)}>
                        <Check size={14} />
                        登録済みの TODO
                        <ArrowRight size={14} />
                      </button>
                    ) : (
                      <Button onClick={() => open({ kind: 'task', origin: n.id, suggestion: a })}>
                        <Plus size={14} />
                        {own ? 'TODO に追加' : '自分で引き取る'}
                      </Button>
                    )}
                  </div>
                  <div className="c spaced">
                    <Tag tone={own ? 'purple' : ''}>{a.owner || '担当未定'}</Tag>
                    <small>{due(a.due)}</small>
                    {cite(a.evidence)}
                  </div>
                </div>
              )
            })}
            {!n.actions.length && <p className="faint">該当なし</p>}
            <h3 className="c">
              <Clock3 size={17} color="#b26836" />
              未決事項・次回の確認
            </h3>
            {n.open.map((p, i) => (
              <p key={i}>
                {p.text} {cite(p.evidence)}
              </p>
            ))}
            {!n.open.length && <p className="faint">該当なし</p>}
          </>
        )}
        {(tab === 1 || (tab === 0 && n.edited)) && (
          <>
            <div className="c between extra">
              <small>{n.edited ? '本人が編集した Markdown' : '保存する本文'}</small>
              <button className="link" onClick={() => open({ kind: 'editNote', note: n })}>
                <Pencil size={14} />
                編集して別の版に保存
              </button>
            </div>
            <pre>{n.markdown}</pre>
          </>
        )}
        {tab === 2 && (
          <>
            {!n.full_transcript && (
              <div className="notebox">
                全文の保存はオフです。各項目の根拠として残した発言だけを表示します。
              </div>
            )}
            {n.cues.map((c, i) => (
              <div
                key={i}
                className={
                  'quote ' + (quote === c.time + '　' + (c.speaker || '話者不明') ? 'highlight' : '')
                }
              >
                <div className="c">
                  <time>{c.time}</time>
                  <b>{c.speaker || '話者不明'}</b>
                </div>
                <p>{c.text}</p>
              </div>
            ))}
            {!n.cues.length && <div className="blank">保持している発言はありません</div>}
          </>
        )}
      </article>
      <footer className="footer c between">
        <div className="c">
          <Button onClick={() => open({ kind: 'editNote', note: n })}>
            <Pencil size={15} />
            編集
          </Button>
          {n.full_transcript && !state.demo && (
            <Button
              disabled={working}
              onClick={async () => {
                const v = await run<{ id: string }>({ op: 'generate', id: n.id })
                if (v) go('notes', v.id)
              }}
            >
              <RefreshCw size={14} />
              再生成
            </Button>
          )}
        </div>
        <Button primary onClick={() => open({ kind: 'share', note: n })}>
          <Send size={15} />
          共有文を作る
        </Button>
      </footer>
    </>
  )
}
