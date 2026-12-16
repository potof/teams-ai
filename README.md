# Teams Assist

Windows 用の個人向け Teams ビューアーです。登録した会話から依頼や約束を見つけ、返信の確認、個人の TODO、会議ごとの Markdown 保存をまとめます。**0.2.0 は検証用です。実際の Teams アカウントではまだ試験していません。** Windows の自動試験は実際の WebView2 と架空の会話を使います。組織の認証やアクセス権、Teams Web の表示は [読み取りテストの手順](docs/account-check.md) で切り分けられます。

[画面付きガイド](docs/guide.md)　·　[起動手順](docs/START.txt)　·　[議事録の出力例](docs/examples/2025-05-14_0930_Sample.md)　·　[Windows ビルドと試験](https://github.com/potof/teams-ai/actions/workflows/verify.yml)　·　[設計時のユースケース](docs/design/teams-use-cases.md)

![今日の画面。未確認の発言、TODO 候補、要返信、今日までの TODO、相手待ちと最近の議事録](docs/screenshots/today.png)

## 始め方

1. [GitHub Actions](https://github.com/potof/teams-ai/actions/workflows/verify.yml) の成功した実行から `Teams-Assist-Windows-x64` を取得し、ZIP 全体を展開します。Windows x64、Microsoft Edge WebView2 Evergreen Runtime が必要です。社内ポリシーに従い、署名のない検証用プログラムを実行できる端末で試してください。
2. `Teams-Assist.exe` を起動します。ZIP 内の `Teams-Assist-Guide.html` で画面例を確認できます。初回画面で「サンプルを試す」を選ぶと、実際のアカウントや接続設定を使わず、画面の操作を確認できます。通常モードに戻るとサンプルの変更は破棄されます。
3. 議事録だけ試す場合は「文字起こしから議事録を作る」で [サンプルの VTT](tests/fixtures/meeting.vtt) を開きます。例の開催日時は 2025 年 5 月 14 日 09 時 30 分です。通常モードで作ると、Markdown が実際に残ります。
4. 実アカウントでの初回確認には ZIP の `Check-Teams.cmd` を使えます。通常モードで会話を取り込むときは `Teams-Assist.exe` を開き「設定」で Teams の表示名・呼び名を入力します。「Teams を開く」で本人がサインインし、会話を開きます。「表示中の会話を登録」でアカウント、組織、会話名を照合して登録します。
5. まず手動で同期し、「確認する会話」で取得件数と範囲を確認します。「設定」→「自動確認・投稿」から定期確認を有効にできます。初期値は 10 分間隔、定期確認オフ、投稿オフです。
6. ウィンドウの × でトレイに格納します。トレイを利用できない場合は × で終了します。通常はトレイの右クリックメニューから「終了」を選びます。自動起動を使う場合は、展開したフォルダーを移動する前に設定を解除してください。

## 5 つの画面

| 画面 | できること |
| --- | --- |
| [今日](docs/screenshots/today.png) | 優先する会話、期限超過と今日の作業、相手待ち、最近の議事録をまとめて表示。チームの絞り込み、TODO の完了と取り消し、未確認の発言と候補への移動 |
| [要返信](docs/screenshots/inbox.png) | 未回答の依頼、質問、約束、担当未確認の候補。原文・後続発言と返信案を照合し、保留、対応済み、対応不要を設定 |
| [自分の TODO](docs/screenshots/tasks.png) | 候補を確認して登録。既存の TODO に参照元を追加。期限、メモ、サブタスク、履歴を管理 |
| [相手待ち](docs/screenshots/waiting.png) | 自分からの依頼と、その後に届いた発言、次の確認予定、フォロー文の下書きを表示 |
| [議事録](docs/screenshots/minutes.png) | 要点、決定事項、担当、期限、未決事項を発言と照合。Markdown と根拠の表示、新版の保存、共有文の編集 |

「今日」または右上のベル → [未確認の発言](docs/screenshots/unreviewed.png) に、受信した新着・編集が残ります。AI が依頼と判定しなかった発言も会話別に確認できます。明示的に確認済みにするか、項目を対応済み・保留・対応不要にするまで、原文の保持範囲内で次の同期後も残ります。一括確認の対象は表示した版に限り、あとから届いた発言や編集は未確認のままです。トレイには赤（取得・投稿の要確認）、橙（未確認の発言）、緑（今日までの TODO や相手待ちの確認）の順で印を表示します。右クリックで「今日」「未確認の発言」「TODO を追加」を開けます。

「今日」の [TODO 候補](docs/screenshots/candidates.png) には、未対応の会話と会議の最新版から抽出した自分の担当分が並びます。選択して一括登録、個別編集、同名の作業への関連付け、候補の非表示と再表示ができます。抽出漏れは [未確認の発言や原文から直接登録](docs/screenshots/from-message.png) できます。アプリ内の確認状態と Teams の既読は別々に管理します。Teams で会話を開くと開封確認に影響する場合があります。

| 操作 | キー |
| --- | --- |
| 今日、要返信、自分の TODO、相手待ち、議事録 | Ctrl + 1 ～ 5 |
| [端末内を検索](docs/screenshots/search.png) | Ctrl + K。空白区切りで複数語を指定し、↑ ↓ で選択、Enter で開く |
| TODO の追加 | Ctrl + N |
| 返信案の下書き保存 | 入力欄で Ctrl + S |

## AI と投稿

- 社内で利用を許可された OpenAI Chat Completions 互換 API を設定します。ベース URL、`/v1` または `/chat/completions` までを入力できます。HTTPS を使用します。例外はループバックのみです。認証は Bearer、api-key ヘッダー、認証なしから選びます。URL に認証情報を含めないでください。接続テストはダミーの JSON だけを送信します。
- 有効化すると表示名・呼び名、会話名、対象発言と前後の発言、必要に応じて同じ会話内で検索した発言、取り込んだ文字起こしを送ります。未設定時と解析失敗時はローカルのキーワード抽出に切り替え、画面に区別して表示します。候補や担当、期限を原文と照合してください。
- 外部 AI が返せるのは候補と同じ会話内の検索語です。任意コード、宛先の変更、承認、送信はできません。
- アプリからの返信、いいね、会議チャットへの共有は、投稿設定をオンにしてから各件の[宛先と本文を人が確認](docs/screenshots/approval.png)します。承認は 90 秒、1 回限りです。送信直前に本文、発言者、会話、アカウント、新着の有無を照合します。入力欄の下書きを置き換えません。結果が不明なら「実行履歴」から Teams で確認してください。自動再送は行いません。

## 会議の文字起こし

手動取り込みは UTF-8 の VTT、TXT と DOCX に対応します。ファイルは 16 MB までです。開催日時は日本時間で入力します。保存先は `年/月/YYYY-MM-DD_HHmm_会議名.md` です。同じ開催回、同じ内容の再作成を避け、新版や同名ファイルは別名にして既存の編集を保護します。

- 「設定」→「議事録」で専用の取り込みフォルダーを指定すると、同期時に直下の VTT と DOCX を処理します。**既存の DOCX も含む**ため、個人のダウンロードフォルダー全体を指定しないでください。
- 会議チャットとして登録し「まとめ」からの取得を有効にすると、同期時に Teams の画面から開催回を照合して取得を試みます。会議への参加、録音、認証の自動化は行いません。表示や権限が異なる場合は、Teams が許可するダウンロードを使い手動で取り込んでください。
- 文字起こしの全文保持は初期状態でオフです。根拠の発言は残ります。Markdown の自動保存と Teams での共有は別操作です。

## 保存場所

`%LOCALAPPDATA%\jp.local.teamsassist` が既定の保存場所です。

| 場所 | 内容 |
| --- | --- |
| `assist.sqlite` | Windows ユーザーの DPAPI で鍵を保護し、XChaCha20-Poly1305 でアプリデータと API キーを別々に暗号化 |
| `Minutes` | 自動保存した **平文** の Markdown。個人用の保存先を選べます |
| `TeamsWebView2`・`Viewer` | サインイン状態を含む Teams と管理画面の別々のプロファイル |
| `config` | [抽出ルール、AI の指示文、テンプレート、画面設定](config)。初回に作成し、手動の変更を保持 |
| `Incoming` | 会議のダウンロード中に一時的に使う領域 |

原文は初回取得から 30 日、要約・返信案と操作履歴は 90 日が既定です。取得した原文は各会話の直近 400 件まで保持します。TODO、議事録、未解決の送信記録は保持します。期間の短縮で古い項目が削除されます。外部に保存した Markdown や WebView2 のプロファイルには適用されません。

## 実装と試験

- Tauri 2、React、TypeScript、Rust。Windows の専用 WebView2 で Teams Web を開き、ネイティブ CDP から画面を操作します。外部向けデバッグポートを開きません。Graph API や Teams の非公開 API をアプリから直接呼び出さず、Power Automate も使いません。Teams Web 自体の通常通信が許可されている必要があります。
- 登録上限は 50 会話です。初回は表示範囲から、次回以降は前回の確認位置まで、設定した上限内でスクロールします。会話や本文が仮想化され一覧に見えていない場合、未取得区間がある場合、サインインが切れた場合は「確認する会話」で状態を確認してください。全履歴の取得や見落としゼロを保証しません。
- 通常起動中は Teams を手動で表示して「読み取りテスト」を押すと、発言・投稿者・日時・ID の件数を確認できます。コピーする診断結果は数値のみです。設定の「データ管理」から設定フォルダーを開き、必要に応じて [teams-selectors.json](config/teams-selectors.json) の CSS セレクターを調整できます。
- Linux はオフラインの試験用です。Windows での実際の組織アカウントのサインイン、チャネル、リアクション、会議のダウンロードはテナントごとに検証が必要です。

### 開発環境

Node.js 24、安定版の Rust、Git を用意します。Windows は MSVC の C++ ビルドツールと Windows SDK、Linux は C/C++ コンパイラ、pkg-config、OpenSSL の開発用ファイルが必要です。

```sh
npm ci
npm run build
npx playwright install chromium
npm test
npm run lab
```

`npm run lab` は 127.0.0.1:1436 のみで動作します。架空の Teams 画面を Playwright でローカル応答し、Chromium の実 CDP セッションに Windows と同じ操作を送ります。試験用の名前は「鈴木 遥」です。本物のキーや社内データは投入しないでください。試験終了時に作業データは失われます。

Windows 端末がない場合は `node docs/build-guide.mjs` で、12 画面と VTT・Markdown の出力例をまとめた単一の HTML ファイル `artifacts/Teams-Assist-Guide.html` を生成できます。画像を拡大したり、左右の矢印キーでページを移動したり、サンプルを保存したりできます。画面を再撮影するには `npm run build:lab` の後、`npm run lab` を停止した状態で `node docs/capture.mjs` を実行します。

Windows では `npm run tauri dev` で開発画面を起動できます。PowerShell 7 から `./tools/build-windows.ps1` を実行すると、リリースビルド、DPAPI、SQLite、Markdown、管理画面でのサンプル起動とトレイからの画面切り替え、非表示の WebView2 での模擬会話の読み取り・入力・新着時の送信停止・送信後の反映を検証し、`artifacts` に ZIP を生成します。実際の Teams や API キーを使わずに診断します。

[試験用の会議ファイル](tests/fixtures/meeting.vtt) · [初期の画面案](docs/design/teams-assist.html) · [サードパーティーの利用条件](docs/licenses)
