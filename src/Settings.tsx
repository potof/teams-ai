import { useState } from 'react'
import { FolderOpen, ShieldCheck, TestTube2 } from 'lucide-react'
import { type Config, useApp } from './domain'
import { Button, Field, IconBtn, Tabs, Toggle, Warn } from './ui'

export function Settings({ initial = 0 }: { initial?: number }) {
  const {
    state: { w, demo, lab, has_key, config_dir },
    open,
    run,
    notify,
    working,
  } = useApp()
  const [cfg, set] = useState(w.config)
  const [tab, choose] = useState(initial)
  const [aliases, setAliases] = useState(cfg.aliases.join('、'))
  const [token, change] = useState('')
  const [clearKey, setClear] = useState(false)
  const [result, setResult] = useState('')
  const [review, setReview] = useState(false)
  const update = (v: Partial<Config>) => {
    set({ ...cfg, ...v })
    setReview(false)
    setResult('')
  }
  const number = (
    label: string,
    key: 'chat_days' | 'summary_days' | 'audit_days' | 'max_scrolls' | 'interval_minutes',
    max = 3650,
  ) => (
    <Field label={label}>
      <input
        type="number"
        min={key === 'max_scrolls' ? 0 : 1}
        max={max}
        value={cfg[key]}
        onChange={(e) => update({ [key]: Number(e.target.value) })}
      />
    </Field>
  )
  const folder = async (key: 'watch_dir' | 'output_dir') => {
    const r = await run<{ dir: string } | null>({ op: 'choose' })
    if (r) update({ [key]: r.dir })
  }
  const keyChanged = cfg.endpoint.trim() !== w.config.endpoint.trim() || cfg.auth !== w.config.auth
  const shorten =
    cfg.chat_days < w.config.chat_days ||
    cfg.audit_days < w.config.audit_days ||
    cfg.summary_days < w.config.summary_days
  async function save(probe = false) {
    if (!probe && shorten && !review) {
      setReview(true)
      choose(4)
      return
    }
    const conf = {
      ...cfg,
      aliases: aliases
        .split(/[,、\n]/)
        .map((x) => x.trim())
        .filter(Boolean),
    }
    const r = await run<{ cleared?: boolean; ok?: boolean }>({
      op: probe ? 'probe' : 'config',
      config: conf,
      key: token,
      clear_key: clearKey,
    })
    if (r === undefined) return
    if (probe) {
      setResult('テスト用 JSON の応答を確認しました。')
      return
    }
    open(null)
    notify(r.cleared && has_key ? '設定を保存し、以前の API キーを削除しました' : '設定を保存しました')
  }
  if (demo)
    return (
      <>
        <div className="notebox">
          サンプルは架空のデータで動作しています。実際の Teams や AI API には接続しません。
        </div>
        <p>本番の設定を変更するには、サンプルを終了してください。</p>
        <div className="modalfoot">
          <Button onClick={() => open({ kind: 'help' })}>使い方</Button>
          <Button primary onClick={() => open({ kind: 'demo' })}>
            サンプルを終了
          </Button>
        </div>
      </>
    )
  return (
    <>
      <Tabs
        choices={['本人情報', '自動確認・投稿', '社内 AI', '議事録', 'データ管理']}
        tab={tab}
        set={choose}
      />
      <div className="formtab">
        {tab === 0 && (
          <>
            <h3>自分の発言を見分ける</h3>
            <Field
              label="Teams の表示名"
              hint={
                lab
                  ? '模擬 Teams の利用者は「鈴木 遥」です。'
                  : '実際の Teams に表示されるフルネームを指定してください。'
              }
            >
              <input
                autoFocus
                maxLength={100}
                placeholder="例　鈴木 遥"
                value={cfg.user}
                onChange={(e) => update({ user: e.target.value })}
              />
            </Field>
            <Field
              label="呼び名・別表記"
              hint="複数ある場合は読点で区切ります。ほかの人と重なる呼び名には注意してください。"
            >
              <input
                placeholder="例　鈴木、Haruka Suzuki"
                value={aliases}
                onChange={(e) => setAliases(e.target.value)}
              />
            </Field>
            <Field
              label="所属組織の表示名（任意）"
              hint="本人確認用のメモです。取得時には Teams に表示されたアカウントと組織を照合します。"
            >
              <input
                placeholder="例　開発本部"
                value={cfg.organization}
                onChange={(e) => update({ organization: e.target.value })}
              />
            </Field>
            <Toggle
              label="起動時に「今日」を優先（従来の一覧）"
              checked={cfg.start_today}
              set={(start_today) => update({ start_today })}
              hint="分割表示では要返信・TODO・相手待ちをまとめて表示します。"
            />
            <button className="link" onClick={() => choose(2)}>
              社内 AI を設定する
            </button>
          </>
        )}
        {tab === 1 && (
          <>
            <h3>サインイン中の定期確認</h3>
            <Toggle
              label="文字起こしの取り込みフォルダーを定期確認"
              checked={cfg.automatic}
              set={(automatic) => update({ automatic })}
              hint="表示範囲の監視はこの設定にかかわらず約10秒ごとです。未読の会話は自動で開きません。"
            />
            <div className="formcols extra">
              {number('確認間隔（分）', 'interval_minutes', 1440)}
              {number('過去へスクロールする上限（回）', 'max_scrolls', 25)}
            </div>
            {!lab && (
              <Toggle
                label="Windows サインイン時に起動する"
                hint="トレイに常駐します。終了はトレイのメニューから行えます。"
                checked={cfg.start_at_login}
                set={(start_at_login) => update({ start_at_login })}
              />
            )}
            <h3 className="c">
              <ShieldCheck size={17} />
              投稿の承認
            </h3>
            <Toggle
              label="承認した返信・いいね・議事録の共有を許可"
              checked={cfg.allow_posting}
              set={(allow_posting) => update({ allow_posting })}
              hint="すべての操作に1件ずつ承認が必要です。無人の投稿は行いません。"
            />
            {cfg.allow_posting && !w.config.allow_posting && (
              <Warn>承認後は実際の Teams で操作を試みます。最初はテスト用の会話でご確認ください。</Warn>
            )}
          </>
        )}
        {tab === 2 && (
          <>
            <h3>社内で承認された AI API</h3>
            {lab ? (
              <Warn>試験用ブラウザーでは API 通信を行いません。Windows アプリで設定できます。</Warn>
            ) : (
              <>
                <p className="faint">
                  OpenAI Chat Completions
                  互換の接続先に対応しています。未設定の場合は端末内でルールに基づいて抽出します。
                </p>
                <Toggle
                  label="会話と文字起こしの解析に使う"
                  checked={cfg.use_ai}
                  set={(use_ai) => update({ use_ai })}
                  hint="会話名、氏名、対象の発言やその前後、取り込む文字起こしを設定した API に送ります。"
                />
                <Field
                  label="接続先 URL"
                  hint="HTTPS のベース URL または /chat/completions までを指定します。"
                >
                  <input
                    autoComplete="off"
                    placeholder="https://ai.example.co.jp/v1"
                    value={cfg.endpoint}
                    onChange={(e) => update({ endpoint: e.target.value })}
                  />
                </Field>
                <div className="formcols">
                  <Field label="モデル・デプロイ名">
                    <input value={cfg.model} onChange={(e) => update({ model: e.target.value })} />
                  </Field>
                  <Field label="認証方式">
                    <select
                      value={cfg.auth}
                      onChange={(e) => update({ auth: e.target.value as Config['auth'] })}
                    >
                      <option value="bearer">Bearer</option>
                      <option value="api-key">api-key ヘッダー</option>
                      <option value="none">なし</option>
                    </select>
                  </Field>
                </div>
                {cfg.auth !== 'none' && (
                  <Field label="API キー" hint="キーは Windows ユーザーに紐づく暗号鍵で保護されます。">
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={token}
                      placeholder={
                        has_key && !keyChanged && !clearKey ? '登録済み（空欄で維持）' : 'キーを入力'
                      }
                      onChange={(e) => {
                        change(e.target.value)
                        setClear(false)
                        setResult('')
                      }}
                    />
                  </Field>
                )}
                {has_key && !keyChanged && !token && (
                  <Toggle label="保存済みのキーを削除" checked={clearKey} set={setClear} />
                )}
                {has_key && keyChanged && (
                  <Warn>接続先または認証方式が変わるため、以前のキーは使われません。</Warn>
                )}
                <Button disabled={working || !cfg.endpoint || !cfg.model} onClick={() => save(true)}>
                  <TestTube2 size={15} />
                  接続テスト
                </Button>{' '}
                <small>{result || '実際の会話や文字起こしは使用しません。'}</small>
              </>
            )}
          </>
        )}
        {tab === 3 && (
          <>
            <h3>議事録を Markdown で自動保存</h3>
            <label className="field">保存先</label>
            <div className="directory c">
              <span className="fill">{lab ? '試験用の一時フォルダー' : cfg.output_dir}</span>
              {!lab && (
                <>
                  <IconBtn
                    title="保存先を開く"
                    disabled={cfg.output_dir !== w.config.output_dir}
                    onClick={() => run({ op: 'directory', kind: 'minutes' })}
                  >
                    <FolderOpen size={17} />
                  </IconBtn>
                  <Button onClick={() => folder('output_dir')}>変更</Button>
                </>
              )}
            </div>
            <small>
              年・月のフォルダーに平文の .md を作成します。社内規定に沿った保存先を選んでください。
            </small>
            <Toggle
              label="手動同期時に会議の「まとめ」から文字起こしを取得"
              checked={cfg.auto_recap}
              set={(auto_recap) => update({ auto_recap })}
              hint="会議として登録したチャットが対象です。開催日時が取得できる場合に限ります。"
            />
            <Toggle
              label="文字起こしの全文をアプリ内に保持"
              checked={cfg.save_transcript}
              set={(save_transcript) => update({ save_transcript })}
              hint="オフの場合は根拠の発言を保持します。変更は次回の作成から反映されます。"
            />
            {!lab && (
              <>
                <h3>専用フォルダーから取り込む</h3>
                <div className="directory c">
                  <span className="fill">{cfg.watch_dir || '未設定'}</span>
                  {cfg.watch_dir && <Button onClick={() => update({ watch_dir: '' })}>解除</Button>}
                  <Button onClick={() => folder('watch_dir')}>選択</Button>
                </div>
                <small>
                  同期時に直下の VTT と DOCX
                  を取り込みます。既存ファイルも対象です。議事録専用フォルダーを選んでください。
                </small>
              </>
            )}
          </>
        )}
        {tab === 4 && (
          <>
            <h3>端末内の保持期間</h3>
            <div className="formcols three">
              {number('原文（日）', 'chat_days')}
              {number('要約・返信案（日）', 'summary_days')}
              {number('操作履歴（日）', 'audit_days')}
            </div>
            <p className="faint">
              TODO と議事録、未確認の送信記録は保持します。Teams の WebView2 プロファイルや保存した Markdown
              はこの設定の対象外です。
            </p>
            {shorten && (
              <Warn>
                {review ? '再度「短縮して保存」で適用します。' : ''}
                新しい期間を過ぎたデータは保存時に削除され、元に戻せません。
              </Warn>
            )}
            {!lab && (
              <>
                <h3>解析ルールとテンプレート</h3>
                <div className="directory c">
                  <span className="fill">{config_dir}</span>
                  <Button onClick={() => run({ op: 'directory', kind: 'config' })}>
                    <FolderOpen size={15} />
                    開く
                  </Button>
                </div>
                <small>指示文、抽出ルール、議事録テンプレート、Teams の画面設定を編集できます。</small>
              </>
            )}
            <div className="c extra">
              <button className="link" onClick={() => open({ kind: 'demo' })}>
                サンプルを試す
              </button>
              <button className="link" onClick={() => open({ kind: 'help' })}>
                使い方
              </button>
            </div>
          </>
        )}
      </div>
      <div className="modalfoot">
        <Button onClick={() => open(null)}>キャンセル</Button>
        <Button primary disabled={working} onClick={() => save()}>
          {review && shorten ? '短縮して保存' : '設定を保存'}
        </Button>
      </div>
    </>
  )
}
