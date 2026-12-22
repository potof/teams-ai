// Run with Node.js 24. Packages the screenshots and example files for readers
// without a Windows machine. No WebView, Teams, AI API, network or user data.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

const read = (name) => readFileSync(new URL(name, import.meta.url))
const embed = (mime, file) => 'data:' + mime + ';base64,' + read(file).toString('base64')
const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const logo = embed('image/svg+xml', '../public/logo.svg')
const md = 'examples/2025-05-14_0930_Sample.md'
const vtt = '../tests/fixtures/meeting.vtt'
const pages = [
  [
    'desk',
    '対応一覧',
    '左で仕事を選び、右で会話を見る',
    '画像はサンプルです。通常は右に Teams Web が表示されます。監視は未読の会話を開きませんが、Teams が表示した会話は既読になる場合があります。左上の分割アイコンで従来の一覧を開きます。',
  ],
  [
    'desk-detail',
    '原文連動',
    '発言の前後を確かめる',
    '項目を選ぶと右上に保存済みの内容が表示されます。原文連動 ON では Teams の該当発言に移動し、既読になることがあります。OFF で保存済みの内容だけを確認できます。',
  ],
  [
    'desk-meetings',
    '会議・議事録',
    '開催回を選んで AI で要約する',
    '会議チャットのまとめで識別した日時や、取り込みフォルダーの文字起こしを表示します。社内 AI を設定してから対象を確認し、要約して保存します。サンプルでは AI は使用しません。',
  ],
  [
    'today',
    '今日',
    '朝いちばんに、返事と今日の締め切りを確認する',
    '未確認の発言、要返信、今日までの TODO、相手待ち、最近の議事録をまとめました。チーム名で絞り込めます。丸印で完了した TODO は、直後に「元に戻す」を選べます。',
  ],
  [
    'inbox',
    '要返信',
    '返信する前に、依頼と登録済みの期限を比べる',
    '共有を17時から15時に早められるか、佐藤さんから相談が届きました。会話の原文と関連する TODO を確認し、返信案を編集します。',
  ],
  [
    'unreviewed',
    '未確認の発言',
    '離席中に届いた発言をまとめて確認する',
    '「今日」または右上のベルから開きます。依頼として抽出されなかった発言も残ります。確認中に届いた新着や編集は一括確認の対象から外れます。',
  ],
  [
    'from-message',
    '原文から登録',
    '依頼の言葉を読みながら、期限と作業名を決める',
    'どの発言からでも TODO にできます。登録時にアプリ内で確認済みにするかを選べます。キャンセルすれば何も追加されません。日本時間の「今日」「明日」「来週の月曜」を選べます。',
  ],
  [
    'candidates',
    'TODO 候補',
    '会話と会議から、自分の作業を選んで登録する',
    '「今日」から候補を開き、必要な行だけを選びます。ここでは会話から 1 件、議事録から 1 件を選択しました。既存の作業への追加、個別の編集、非表示と再表示もできます。',
  ],
  [
    'tasks',
    '自分の TODO',
    'チャットの依頼を作業として登録する',
    '作業名、担当、期限を確認して登録します。同じ作業を会議でも話したときは、既存の TODO に議事録を関連付けられます。',
  ],
  [
    'waiting',
    '相手待ち',
    '自分が依頼した作業の返事を追う',
    '依頼した日時と次に確認する予定が分かります。後続の発言を読み、必要であれば確認メッセージを編集します。',
  ],
  [
    'minutes',
    '議事録',
    '会議の決定事項を発言時刻から確かめる',
    'Teams の文字起こしから会議ごとの Markdown を保存します。担当や期限の根拠を確認し、自分の作業を TODO に登録できます。',
  ],
  [
    'search',
    '検索',
    '原文、TODO、議事録を一度に探す',
    'Ctrl + K から、空白で区切った複数の語で検索できます。種類を選ぶと結果を絞り込めます。矢印キーで選び、Enter で開きます。検索は端末内のデータだけを使います。',
  ],
  [
    'approval',
    '送信の承認',
    '宛先と本文を見てから、1件ずつ承認する',
    '初期設定では投稿はオフです。許可した後も承認は1回限りで90秒間有効です。新着や編集があれば送信を止め、結果が不明なときは再送しません。',
  ],
  [
    'check-start',
    '読み取りテスト',
    '本物のアカウントで試す前に、動作範囲を確認する',
    'Windows で Check-Teams.cmd を開くと、専用画面が表示されます。通常起動と別の一時プロファイルを使います。会話の表示で既読になる場合があります。テスト中はアプリからの投稿や社内 AI への送信を行いません。',
  ],
  [
    'check-results',
    '診断結果',
    '読み取れた発言と識別情報の件数を見比べる',
    'これは架空の 3 発言で実行した結果です。実際の Teams アカウントは未検証です。「件数をコピー」には本文、氏名、ID の値や URL は含まれません。成功しても投稿や文字起こしの取得までは確認できません。',
  ],
  [
    'example',
    '出力例',
    'AI 未設定時に自動保存された Markdown',
    '同梱の架空の会議を、アプリのローカル抽出で実際に処理した出力です。発言時刻 00:14:22 にある「木曜の17時まで」が 5 月 15 日 17 時に変換されています。',
  ],
]
const number = (i) => String(i + 1).padStart(2, '0')
const links = pages
  .map(([id, name], i) => '<a href="#' + id + '"><small>' + number(i) + '</small>' + name + '</a>')
  .join('')
const download = (mime, file, label, name = file.split('/').at(-1)) =>
  '<a class="dl" href="' + embed(mime, file) + '" download="' + name + '">' + label + '</a>'
const articles = pages
  .map(([id, name, title, description], i) => {
    const body =
      id === 'example'
        ? '<div class="files">' +
          download('text/vtt', vtt, '入力した VTT', '2025-05-14_0930_Sample.vtt') +
          download('text/markdown', md, '生成した Markdown') +
          '</div><pre>' +
          escape(read(md).toString('utf8')) +
          '</pre>'
        : '<button class="shot" type="button" aria-label="' +
          name +
          'の画面を拡大"><img alt="' +
          name +
          'の実装画面" width="1440" height="950" src="' +
          embed('image/png', 'screenshots/' + id + '.png') +
          '"></button>'
    const next = pages[(i + 1) % pages.length]
    return (
      '<article id="' +
      id +
      '" aria-labelledby="' +
      id +
      '-heading">' +
      '<div class="over"><b>' +
      number(i) +
      '　' +
      name +
      '</b><a href="#' +
      next[0] +
      '">' +
      (i === pages.length - 1 ? '最初へ戻る' : '次へ　' + next[1]) +
      '　→</a></div>' +
      '<h1 id="' +
      id +
      '-heading">' +
      title +
      '</h1><p>' +
      description +
      '</p>' +
      body +
      '</article>'
    )
  })
  .join('\n')

const script = String.raw`
const nav=[...document.querySelectorAll('nav a')], panels=[...document.querySelectorAll('article')], dialog=document.querySelector('dialog')
function activate() {
  const i=Math.max(0,panels.findIndex(section=>section.id===location.hash.slice(1)))
  panels.forEach((s,j)=>{s.hidden=i!==j})
  nav.forEach((a,j)=>{if(i===j)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')})
  nav[i].scrollIntoView({block:'nearest',inline:'nearest'})
  document.title=nav[i].textContent.slice(2)+' | Teams Assist'
  window.scrollTo(0,0)
}
activate()
window.addEventListener('hashchange',activate)
window.addEventListener('keydown',e=>{
  if(dialog.open || e.ctrlKey||e.altKey||e.metaKey||e.isComposing)return
  if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return
  e.preventDefault()
  const i=panels.findIndex(panel=>!panel.hidden)
  location.hash=panels[(i+panels.length+(e.key==='ArrowRight'?1:-1))%panels.length].id
})
document.querySelectorAll('.shot').forEach(btn=>btn.addEventListener('click',()=>{
  const img=btn.querySelector('img')
  dialog.querySelector('img').src=img.src
  dialog.querySelector('img').alt=img.alt
  dialog.showModal()
  dialog.querySelector('div').scrollTo(0,0)
}))
dialog.querySelector('button').onclick=()=>dialog.close()
dialog.querySelector('img').onclick=()=>dialog.close()
`
const hash = createHash('sha256').update(script).digest('base64')
const html =
  '<!DOCTYPE html><html lang="ja"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width, initial-scale=1"><title>Teams Assist | 画面ガイド</title>' +
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-" +
  hash +
  "'; form-action 'none'; base-uri 'none'\">" +
  '<link rel="icon" href="' +
  logo +
  '"><style>' +
  `
*{box-sizing:border-box}
body{margin:0;background:#f6f7fc;color:#1e2239;font:15px/1.7 'Segoe UI','Yu Gothic UI','Hiragino Sans','Noto Sans CJK JP',sans-serif}
[hidden]{display:none!important}
a,button{font:inherit;color:inherit;text-decoration:none;cursor:pointer}
a:focus-visible,button:focus-visible{outline:3px solid #716af1;outline-offset:3px}
header,header strong,.over,.files,nav a{display:flex;align-items:center}
header,.over{justify-content:space-between}
header{height:62px;background:#242641;color:white;padding:0 clamp(18px,3vw,56px)}
header strong{gap:10px;font-size:20px;letter-spacing:-.4px}
header span{font-size:13px;color:#dedff6}
.wrap{width:min(96%,1540px);margin:auto;display:grid;grid-template-columns:202px minmax(0,1fr);gap:clamp(18px,3vw,48px)}
aside{position:sticky;top:0;align-self:start;padding:22px 0;max-height:100dvh;overflow:auto;scrollbar-width:thin}
nav{display:grid;gap:3px}
nav a{font-size:14px;font-weight:600;color:#464b6c;letter-spacing:.02em;gap:12px;padding:8px 13px;border-radius:9px;white-space:nowrap}
small{font-size:12px;color:#717691;font-weight:600;letter-spacing:.07em;font-variant-numeric:tabular-nums}
nav a:hover{background:#ebedf8}
nav a[aria-current]{background:#e6e7ff;color:#413ac2}
nav a[aria-current] small{color:#5149ce}
aside p{font-size:12px;padding:18px 12px;margin:22px 0 0;border-top:1px solid #dddff0;line-height:1.9}
main{min-width:0}
article{padding:30px 20px 44px 0}
h1{font-size:clamp(21px,2.1vw,31px);letter-spacing:.01em;line-height:1.5;margin:12px 0 8px}
p{color:#565d7b;margin:0 0 22px;max-width:75em}
.over{font-size:14px;gap:8px;color:#534ac4}
.over a:hover{text-decoration:underline}
.shot{display:block;background:white;width:100%;padding:0;border:1px solid #d8dbef;border-radius:12px;box-shadow:0 6px 24px #1a22510c;overflow:hidden;cursor:zoom-in}
.shot img{width:100%;height:auto;display:block}
.files{gap:12px;flex-wrap:wrap}
.dl{font-weight:600;font-size:14px;background:white;color:#4942c3;border:1px solid #d5d6ef;padding:8px 16px;border-radius:8px}
.dl:last-child{background:#554fc9;color:white;border-color:#554fc9}
pre{background:white;border:1px solid #dddff1;border-radius:12px;padding:clamp(16px,2vw,36px);font:14px/1.8 Consolas,'Yu Gothic UI',monospace;white-space:pre-wrap;overflow-wrap:anywhere}
dialog{max-width:98vw;width:fit-content;max-height:98vh;padding:0;border:0;border-radius:10px;overflow:hidden}
dialog::backdrop{background:#11132edb}
dialog button{display:block;padding:9px 20px;margin-left:auto;background:white;color:#4942c3;border:0;font-weight:700}
dialog div{max-height:calc(98vh - 47px);overflow:auto}
dialog img{display:block;cursor:zoom-out}
@media (max-width:900px){
  header{height:54px}header strong{font-size:17px}header span{font-size:12px}
  .wrap{display:block;width:100%}aside{max-height:none;background:#f6f7fc;position:relative;padding:10px 0;border-bottom:1px solid #e2e4ee}
  aside p{display:none}nav{display:flex;overflow-x:auto;flex-wrap:wrap;padding:0 10px;gap:2px}nav a{padding:7px 9px;gap:6px;font-size:13px}
  article{padding:18px 16px 40px}p{font-size:14px}.over{font-size:13px}h1{margin-top:17px}
}
` +
  '</style></head><body>' +
  '<header><strong><img src="' +
  logo +
  '" width="33" height="33" alt="">Teams Assist</strong><span>画面ガイド　0.3.0</span></header>' +
  '<div class="wrap"><aside><nav aria-label="画面一覧">' +
  links +
  '</nav><p>画像を押すと拡大できます。左右の矢印キーでページを移動できます。<br><br>架空のデータで撮影した画面です。Teams には接続しません。</p></aside>' +
  '<main>' +
  articles +
  '</main></div>' +
  '<dialog aria-label="拡大した画面"><button type="button">閉じる　×</button><div><img alt=""></div></dialog>' +
  '<script>' +
  script +
  '</script></body></html>'
const output = new URL('../artifacts/Teams-Assist-Guide.html', import.meta.url)
mkdirSync(new URL('.', output), { recursive: true })
writeFileSync(output, html)
console.log(fileURLToPath(output))
