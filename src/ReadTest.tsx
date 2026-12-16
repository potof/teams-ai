import { ArrowRight, CheckCircle2, CircleAlert, ShieldCheck } from 'lucide-react'
import { useApp } from './domain'
import { Button, Tag, Warn } from './ui'

export function ReadTest() {
  const { teams, working } = useApp()
  return (
    <div className="check-layout">
      <section className="check-start">
        <div className="c">
          <img src="/logo.svg" alt="" width="37" height="37" />
          <b>Teams Assist</b>
          <Tag tone="teal">テスト専用</Tag>
        </div>
        <h1>Teams の読み取りテスト</h1>
        <p>
          表示中の発言や会話を、この PC
          で識別できるか確認します。通常のアプリとは別の一時プロファイルを使用します。
        </p>
        <ol>
          <li>「Teams を開く」を押し、Microsoft の画面でサインインします。</li>
          <li>テスト用の会話を選び、最新の発言が見える位置まで移動します。</li>
          <li>上部の「読み取りテスト」を押し、画面の発言数と照らし合わせます。</li>
        </ol>
        <p className="c">
          <ShieldCheck size={20} color="#137462" />
          このテストは会話の登録、投稿、定期確認、社内 AI
          への送信を行いません。診断結果には件数と識別の成否だけが含まれます。
        </p>
        <Warn>
          Teams 上での手動操作は実際に反映されます。会話を開くと既読や開封確認に影響する場合があります。
        </Warn>
        <div className="c between wrap extra">
          <small>テストを終了するときはウィンドウを閉じます。</small>
          <Button primary disabled={working} onClick={() => teams()}>
            Teams を開く
            <ArrowRight size={16} />
          </Button>
        </div>
      </section>
    </div>
  )
}
const labels: Record<string, string> = {
  account: 'アカウント欄',
  tenant: '組織名の欄',
  title: '会話の見出し',
  side: '会話一覧の行',
  pane: 'メッセージ領域',
  body: '本文の欄',
  author: '投稿者の欄',
  time: '発言時刻の欄',
  editor: '入力欄',
  composer: '作成領域',
  send: '送信ボタン',
  like: 'いいねボタン',
  recap: '会議のまとめ',
}
export function Diagnostics({ counts: c }: { counts: Record<string, number> }) {
  const { teams, notify, run, open, state, working } = useApp()
  const invalid = Object.values(c).includes(-1)
  const ready = !!(c.titleKnown && c.messages)
  const verified = !!(c.accountKnown && c.keyKnown && !c.conflict)
  const details = c.authors === c.messages && c.timestamps === c.messages && c.stable === c.messages
  const good = ready && verified && details && !c.partial && !!c.end
  const issues: string[] = []
  if (invalid) issues.push('画面要素の設定に誤りがあります。通常起動時の設定ファイルを確認してください。')
  else if (!ready) issues.push('チャットかチャネルを開き、発言が表示されてからもう一度試してください。')
  else {
    if (c.conflict)
      issues.push('一覧と見出しが一致しません。会話の切り替えが終わってから再度お試しください。')
    else if (!verified)
      issues.push('アカウントか会話 ID を特定できません。通常起動時もこの状態では一時取り込みに限られます。')
    if (!c.end) issues.push('最新の発言までスクロールし、もう一度試してください。')
    if (c.partial) issues.push('一部の発言が重複、切り詰め、または省略されています。')
    if (!details)
      issues.push(
        '投稿者、日時、発言 ID の一部が不明です。本人の判定や期限の推定、返信先の確認に影響します。',
      )
  }
  async function exit() {
    if ((await run({ op: 'teams', visible: false })) !== undefined) open(null)
  }
  return (
    <>
      <div className={'check-result ' + (good ? 'success' : '')}>
        <h3 className="c">
          {good ? <CheckCircle2 size={19} /> : <CircleAlert size={19} />}
          {good
            ? '画面の発言と会話を識別できました'
            : ready
              ? '発言を取得しました。確認が必要です'
              : '発言を読み取れませんでした'}
        </h3>
        {issues.map((text) => (
          <p key={text}>{text}</p>
        ))}
        {good && (
          <p>
            表示中の範囲で {c.messages} 件を検出しました。投稿、再取得、文字起こしの取得は試していません。
          </p>
        )}
      </div>
      <div className="diagnostics main-counts">
        {(
          [
            ['発言', c.messages],
            ['投稿者あり', c.authors],
            ['日時あり', c.timestamps],
            ['発言 ID あり', c.stable],
          ] as const
        ).map(([label, n]) => (
          <div className="c between" key={label}>
            <span>{label}</span>
            <b>{n} 件</b>
          </div>
        ))}
        {(
          [
            ['アカウント', c.accountKnown],
            ['会話 ID', c.keyKnown],
          ] as const
        ).map(([label, yes]) => (
          <div className="c between" key={label}>
            <span>{label}</span>
            <Tag tone={yes ? 'teal' : 'orange'}>{yes ? '識別済み' : '不明'}</Tag>
          </div>
        ))}
      </div>
      <details className="check-details">
        <summary>画面要素の検出数</summary>
        <div className="diagnostics">
          {Object.entries(labels).map(([k, label]) => (
            <div className="c between" key={k}>
              <span>{label}</span>
              <Tag tone={c[k] < 0 ? 'red' : c[k] ? 'teal' : ''}>{c[k] < 0 ? '設定エラー' : c[k]}</Tag>
            </div>
          ))}
        </div>
        <small>
          非表示の要素は 0 件です。通常起動では「設定」→「データ管理」から teams-selectors.json
          を確認できます。
        </small>
      </details>
      <p className="faint spaced">診断結果には本文、氏名、会話名、組織名、ID、URL は含まれません。</p>
      <div className="modalfoot">
        <Button disabled={working} onClick={exit}>
          {state.check ? '手順に戻る' : '一覧に戻る'}
        </Button>
        <Button
          onClick={() =>
            navigator.clipboard
              .writeText(JSON.stringify(c, null, 2))
              .then(() => notify('件数をコピーしました'))
              .catch(() => notify('件数をコピーできませんでした'))
          }
        >
          件数をコピー
        </Button>
        <Button primary disabled={working} onClick={() => teams()}>
          Teams に戻る
        </Button>
      </div>
    </>
  )
}
