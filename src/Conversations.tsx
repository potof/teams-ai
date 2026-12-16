import { useState, useEffect } from 'react'
import { ArrowLeft, ArrowRight, FileText, MessagesSquare, Plus, RefreshCw, Trash2 } from 'lucide-react'
import {
  type Inspection,
  type Source,
  useApp,
  sourceOf,
  sourceIssue,
  coverage,
  stamp,
  norm,
  dateTime,
} from './domain'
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

export function Messages({ source, message }: { source: string; message?: string }) {
  const { state, run, open, teams } = useApp()
  const s = sourceOf(state.w, source)
  const [query, change] = useState('')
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
              <button
                className="link"
                onClick={async () => {
                  const res = await run<{ id: string }>({ op: 'pin', id: s.id, message: m.id })
                  if (res)
                    open({
                      kind: 'task',
                      origin: res.id,
                      suggestion: {
                        title: m.text.slice(0, 100),
                        owner: state.w.config.user,
                        due: '',
                        evidence: m.id,
                      },
                    })
                }}
              >
                <Plus size={14} />
                TODO に追加
              </button>
            }
          />
        ))}
      {!s.messages.length && <Blank>保持中のメッセージがありません。</Blank>}
    </>
  )
}
export function SearchDialog() {
  const { state, go, open } = useApp()
  const [q, set] = useState('')
  const { w } = state
  const has = (...xs: string[]) => norm(xs.join(' ')).includes(norm(q))
  const results = [
    ...w.items
      .filter((i) => has(i.title, i.author, i.summary, i.draft))
      .map((i) => ({
        type: i.kind === 'waiting' ? '相手待ち' : '要返信',
        label: i.title,
        sub: i.author + '　' + i.summary,
        click: () => go(i.kind === 'waiting' ? 'waiting' : 'inbox', i.id),
      })),
    ...w.tasks
      .filter((t) => has(t.title, t.requester, t.group, t.memo, ...t.steps.map((s) => s.title)))
      .map((t) => ({
        type: 'TODO',
        label: t.title,
        sub: t.requester + '　' + t.memo,
        click: () => go('tasks', t.id),
      })),
    ...w.notes
      .filter((n) => has(n.title, n.markdown, ...n.cues.map((c) => c.text)))
      .map((n) => ({
        type: '議事録',
        label: n.title,
        sub: dateTime(n.started) + '　' + n.summary,
        click: () => go('notes', n.id),
      })),
    ...w.sources.flatMap((s) =>
      s.messages
        .filter((m) => has(s.identity.title, s.group, m.author, m.text))
        .map((m) => ({
          type: '原文',
          label: m.text,
          sub: s.identity.title + '　' + m.author + '　' + dateTime(m.time),
          click: () => open({ kind: 'messages', source: s.id, message: m.id }),
        })),
    ),
  ]
  return (
    <>
      <input
        id="searchtext"
        autoFocus
        placeholder="発言者、会話名、キーワード"
        value={q}
        onChange={(e) => set(e.target.value)}
      />
      <p className="faint extra">
        端末内の取得済みデータ　{results.length} 件{results.length > 100 ? '（先頭100件）' : ''}
      </p>
      {results.slice(0, 100).map((r, i) => (
        <button className="choice" key={i} onClick={r.click}>
          <Tag tone="purple">{r.type}</Tag>
          <span className="fill">
            <b className="trunc block">{r.label}</b>
            <small className="trunc">{r.sub}</small>
          </span>
        </button>
      ))}
    </>
  )
}
