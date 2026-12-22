import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const nav = (p: Page, name: string) => p.locator('aside').getByTitle(name, { exact: true })
const dialog = (p: Page) => p.getByRole('dialog')
const modal = (p: Page, name: string) => dialog(p).getByRole('button', { name, exact: true })
// The offline server holds a single session. A failed test must not leave the
// sample workspace open for the next browser context.
test.beforeEach(async ({ page: p }) => {
  await p.goto('/')
  await p.locator('[data-assist-ready=yes]').waitFor({ state: 'attached' })
  await p.locator('main').waitFor()
  if (await nav(p, 'サンプルを終了').isVisible()) await leave(p)
})
async function demo(p: Page) {
  await button(p, 'サンプルを試す').click()
  await expect(p.locator('.day-main')).toBeVisible()
  await p.locator('.reply-day').first().click()
  await expect(p.locator('.topdetail h2')).toContainText('移行計画の共有時間について')
}
async function leave(p: Page) {
  await nav(p, 'サンプルを終了').click()
  await modal(p, 'サンプルを終了').click()
  await expect(p.locator('.welcome')).toBeVisible()
}
test('Review, cancel, edit, search and approve one reply without a real account', async ({ page: p }) => {
  await demo(p)
  const draft = p.getByRole('textbox', { name: '返信案' })
  await draft.fill('内容を確認して、改めてご連絡します。')
  await button(p, '下書きを保存').click()
  await button(p, '送信内容を確認').click()
  await expect(dialog(p)).toContainText('リリース準備')
  await expect(dialog(p)).toContainText('内容を確認して、改めてご連絡します。')
  await modal(p, 'キャンセル').click()
  // Discard is an IPC round trip. Only the inbox accepts Ctrl+K.
  await expect(dialog(p)).toHaveCount(0)
  await expect(draft).toHaveValue('内容を確認して、改めてご連絡します。')
  await p.keyboard.press('Control+k')
  await dialog(p).getByRole('combobox').fill('移行計画')
  await expect(dialog(p)).toContainText('開発定例')
  await p.keyboard.press('Escape')
  await button(p, '送信内容を確認').click()
  await dialog(p)
    .getByRole('button', { name: /承認して返信/ })
    .click()
  await expect(p.locator('.qtitle')).toContainText('4 件')
  await button(p, '履歴').click()
  await expect(p.locator('.details')).toContainText('対応済み')
  await leave(p)
})
test('Task, meeting evidence, Markdown export and waiting timeline stay connected', async ({ page: p }) => {
  await demo(p)
  await p.getByRole('button', { name: /関連 TODO/ }).click()
  await expect(p.locator('.details h2')).toHaveText('移行計画を更新して共有する')
  await p.locator('.subtask').nth(1).click()
  await expect(p.locator('.details')).toContainText('2 / 3')
  await button(p, '編集').click()
  await dialog(p).locator('[type=date]').fill('2026-12-20')
  await modal(p, '変更を保存').click()
  await expect(p.locator('.props')).toContainText('2026/12/20')
  await p.getByRole('button', { name: /開発定例.*議事録/ }).click()
  await expect(p.locator('.md')).toContainText('決定事項')
  await p.locator('.cite').first().click()
  await expect(p.locator('.quote.highlight')).toContainText('00:12:08')
  await button(p, 'Markdown').click()
  await expect(p.locator('pre')).toContainText('## アクション')
  const downloaded = p.waitForEvent('download')
  await button(p, 'Markdown を保存').click()
  const d = await downloaded
  expect(d.suggestedFilename()).toBe('2026-12-16_0930_開発定例.md')
  expect(readFileSync(await d.path(), 'utf8')).toContain('## 決定事項')
  await nav(p, '相手待ち').click()
  await expect(p.locator('.timeline')).toBeVisible()
  await button(p, '確認予定を変更').click()
  await dialog(p).getByRole('button', { name: '1時間後まで保留' }).click()
  await button(p, '保留').first().click()
  await expect(p.locator('.details')).toContainText('再表示')
  await leave(p)
})
test('Review only the shown messages without completing tasks or pending requests', async ({ page: p }) => {
  await demo(p)
  await p.getByTitle('お知らせ', { exact: true }).click()
  const panel = dialog(p)
  await panel.getByRole('button', { name: /未確認の発言/ }).click()
  const row = panel.locator('.review-row')
  const total = await row.count()
  expect(total).toBeGreaterThan(1)
  await panel.getByLabel('未確認の会話').selectOption({ index: 1 })
  await expect(row).toHaveCount(1)
  await modal(p, '確認済み').click()
  await expect(row).toHaveCount(total - 1)
  await panel.getByRole('button', { name: /表示中の .* 件を確認済みにする/ }).click()
  await expect(panel).toContainText('未確認の発言はありません。')
  await p.keyboard.press('Escape')
  await expect(p.locator('.qtitle')).toContainText('5 件')
  await expect(nav(p, '自分の TODO')).toContainText('6')
  await leave(p)
})
test('Approval remains reachable at the minimum desktop size and no horizontal overflow', async ({
  page: p,
}) => {
  await demo(p)
  for (const [width, height] of [
    [960, 650],
    [1100, 720],
    [1280, 800],
    [1440, 900],
    [1920, 1080],
  ]) {
    await p.setViewportSize({ width, height })
    await expect(button(p, '送信内容を確認')).toBeInViewport({ ratio: 1 })
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await expect(p.locator('.summary h3')).toBeVisible()
  }
  await leave(p)
})
test('Today filters all actions by team, completes with undo, supports keys and day shortcuts', async ({
  page: p,
}) => {
  await button(p, 'サンプルを試す').click()
  const home = p.locator('.day-main')
  await expect(home.locator('.reply-day')).toHaveCount(3)
  await expect(home.locator('.day-todo')).toHaveCount(2)
  await expect(home.locator('.day-note')).toHaveCount(3)
  await expect(home).toContainText('今日 17:00')
  await expect(home.locator('.mint strong')).toHaveText('5')
  const complete = button(p, '完了にする　週次レポートの数値を確認する')
  await complete.click()
  await expect(home.locator('.day-todo')).toHaveCount(1)
  await button(p, '元に戻す').click()
  await expect(home.locator('.day-todo')).toHaveCount(2)
  await button(p, '企画チーム').click()
  await expect(home.locator('.day-todo')).toHaveCount(1)
  await expect(home.locator('.day-note')).toHaveCount(1)
  await expect(home.locator('.mint strong')).toHaveText('1')
  await home.locator('.day-shortcut').first().click()
  await expect(dialog(p).locator('.review-row')).toHaveCount(2)
  await p.keyboard.press('Escape')
  await button(p, '今日の TODO を追加').click()
  const form = dialog(p),
    date = form.locator('[type=date]')
  await expect(date).toHaveValue('2026-12-16')
  await expect(form.locator('[list=group-options]')).toHaveValue('企画チーム')
  await modal(p, '明日').click()
  await expect(date).toHaveValue('2026-12-17')
  await modal(p, '来週の月曜').click()
  await expect(date).toHaveValue('2026-12-21')
  await form.locator('[type=time]').fill('12:00')
  await modal(p, '期限なし').click()
  await expect(date).toHaveValue('')
  await expect(form.locator('[type=time]')).toHaveValue('')
  await p.keyboard.press('Control+5')
  await expect(form).toBeVisible()
  await p.keyboard.press('Escape')
  await p.keyboard.press('Control+3')
  await expect(p.locator('.qtitle')).toContainText('自分の TODO')
  await p.keyboard.press('Control+1')
  await expect(home).toBeVisible()
  await p.keyboard.press('Control+n')
  await expect(form.getByText('作業名')).toBeVisible()
  await p.keyboard.press('Escape')
  await leave(p)
})

test('Bulk add personal chat and meeting candidates, keep edited titles linked, avoid accidental reimport', async ({
  page: p,
}) => {
  await button(p, 'サンプルを試す').click()
  await p.locator('.day-shortcut.mint').click()
  const d = dialog(p)
  await expect(d.getByRole('checkbox')).toHaveCount(5)
  await expect(modal(p, '選んだ 0 件を登録')).toBeDisabled()
  await d.locator('.suggestion').first().getByText('非表示').click()
  await expect(d.getByRole('checkbox')).toHaveCount(4)
  await d.locator('summary').click()
  await modal(p, '候補に戻す').click()
  await expect(d.getByRole('checkbox')).toHaveCount(5)
  await d.getByLabel('検証環境の使用可否を連絡する').check()
  await d.getByLabel('検証対象の一覧を見直す').check()
  await d.locator('.suggestion').filter({ hasText: '認証設計の変更点' }).getByText('個別に編集').click()
  await d.getByLabel('作業名').fill('認証設計の変更内容を確認')
  await modal(p, 'TODO を登録').click()
  await expect(d.getByRole('checkbox')).toHaveCount(4)
  await modal(p, '選んだ 2 件を登録').click()
  await expect(p.locator('.qtitle')).toContainText('9 件')
  await expect(p.locator('.details')).toContainText('検証環境の使用可否を連絡する')
  await expect(p.locator('.details')).toContainText('田中 健')
  await button(p, 'TODO 候補').click()
  await expect(d.getByRole('checkbox')).toHaveCount(2)
  await expect(d).not.toContainText('認証設計の変更点')
  await p.keyboard.press('Escape')
  await p.locator('.rowitem').filter({ hasText: '検証対象の一覧を見直す' }).click()
  await expect(p.locator('.details')).toContainText('リリース判定会')
  await leave(p)
})

test('Turn an unclassified change into a traceable task without a phantom reply on cancel or save', async ({
  page: p,
}) => {
  await button(p, 'サンプルを試す').click()
  await p.locator('.day-shortcut').first().click()
  const d = dialog(p),
    rows = d.locator('.review-row')
  const first = rows.filter({ hasText: '開発定例' }).first()
  await expect(rows).toHaveCount(9)
  await first.getByText('TODO に追加').click()
  await expect(d.locator('.raw-ref')).toContainText('本日はありがとうございました。')
  await modal(p, 'キャンセル').click()
  await expect(rows).toHaveCount(9)
  await expect(nav(p, '要返信')).toContainText('5')
  await first.getByText('TODO に追加').click()
  await d.getByLabel('作業名').fill('次回のアジェンダを作る')
  await modal(p, '明日').click()
  await d.getByRole('switch', { name: /この発言を確認済み/ }).check()
  await modal(p, 'TODO を登録').click()
  await expect(rows).toHaveCount(8)
  await expect(nav(p, '要返信')).toContainText('5')
  await p.keyboard.press('Escape')
  await nav(p, '自分の TODO').click()
  await expect(p.locator('.details')).toContainText('次回のアジェンダを作る')
  await expect(p.locator('.details')).toContainText('2026/12/17')
  await expect(p.locator('.details')).toContainText('開発定例')
  await leave(p)
})

test('Today has no horizontal clipping at desktop breakpoints and preserves the selected draft', async ({
  page: p,
}) => {
  await demo(p)
  await p.getByRole('textbox', { name: '返信案' }).fill('編集中の内容です')
  await nav(p, '今日').click()
  for (const [width, height] of [
    [960, 650],
    [1061, 710],
    [1280, 760],
    [1440, 950],
    [1920, 1080],
  ]) {
    await p.setViewportSize({ width, height })
    await expect(p.locator('.day-shortcut.mint')).toBeInViewport({ ratio: 1 })
    expect(
      await p.evaluate(() =>
        [
          document.documentElement,
          ...document.querySelectorAll('.day-scroll,.day-panel,.day-grid,.day-todo'),
        ].every((e) => e.scrollWidth <= e.clientWidth + 1),
      ),
    ).toBe(true)
  }
  await p.locator('.reply-day').first().click()
  await expect(p.getByRole('textbox', { name: '返信案' })).toHaveValue('編集中の内容です')
  await leave(p)
})

test('Search combines Japanese terms across fields and navigates without sending drafts', async ({
  page: p,
}) => {
  await demo(p)
  const draft = p.getByRole('textbox', { name: '返信案' })
  await draft.fill('保留中の返信')
  await draft.press('Control+s')
  await expect(p.locator('.draftzone')).toContainText('保存済み')
  await draft.press('Control+k')
  const d = dialog(p)
  const search = d.getByRole('combobox')
  await search.fill('佐藤　移行計画')
  await d.getByRole('button', { name: /^原文/ }).click()
  await expect(d.getByRole('option')).toHaveCount(1)
  await expect(d.getByRole('option')).toContainText('更新と共有')
  await search.press('Enter')
  await expect(d.locator('.msg.last')).toContainText('更新と共有')
  await p.keyboard.press('Escape')
  await p.keyboard.press('Control+k')
  await d.getByRole('button', { name: /^TODO/ }).click()
  await expect(d.getByRole('option')).toHaveCount(6)
  await search.press('ArrowDown')
  const title = await d.locator('[role=option][aria-selected=true] b').innerText()
  await search.press('Enter')
  await expect(p.locator('.details h2')).toHaveText(title)
  await nav(p, '要返信').click()
  await expect(draft).toHaveValue('保留中の返信')
  await expect(p.locator('.qtitle')).toContainText('5 件')
  await leave(p)
})

test('In split view all three lists fit, details follow chat and meeting evidence, and the old viewer stays available', async ({
  page: p,
}) => {
  await button(p, 'サンプルを試す').click()
  await nav(p, 'Teams と分割表示').click()
  await expect(p.locator('.desk')).toBeVisible()
  for (const [width, height] of [
    [960, 650],
    [1366, 768],
    [1600, 900],
  ]) {
    await p.setViewportSize({ width, height })
    for (const name of ['要返信', 'TODO', '相手待ち'])
      await expect(p.getByRole('heading', { name, exact: true })).toBeInViewport()
    const box = await p.locator('.desk-sample').boundingBox()
    expect(box!.x).toBeCloseTo(Math.max(386, width * 0.36), 0)
    expect(box!.y).toEqual(112)
    expect(box!.width).toBeGreaterThan(width / 2)
    expect(await p.locator('.desk-right').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  }
  await p.locator('.inbox .desk-select').first().click()
  await expect(p.locator('.desk-proof')).toContainText('明日の共有を17時から15時')
  await expect(p.locator('.desk-sample .last')).toContainText('明日の共有を17時から15時')
  await button(p, '一覧に戻る').click()
  await p.locator('.tasks .desk-select').first().click()
  await expect(p.locator('.desk-proof')).toContainText('文字起こし 00:08:50')
  await button(p, '会議・議事録').click()
  await expect(p.locator('.meeting-entry')).toHaveCount(4)
  await button(p, '議事録を開く').first().click()
  await expect(p.locator('.details')).toContainText('開発定例')
  await button(p, '従来の一覧を広げる').click()
  await leave(p)
})

test('First setup through real CDP on the offline page, create a TODO and take meeting notes', async ({
  page: p,
}) => {
  await p.getByRole('button', { name: /自分の表示名を入力/ }).click()
  await dialog(p).getByLabel('Teams の表示名', { exact: false }).fill('鈴木 遥')
  await dialog(p).getByLabel('呼び名・別表記', { exact: false }).fill('鈴木')
  await modal(p, '自動確認・投稿').click()
  await dialog(p)
    .getByRole('switch', { name: /承認した返信/ })
    .check()
  await modal(p, '設定を保存').click()
  await p.getByRole('button', { name: /模擬 Teams を開く/ }).click()
  await button(p, '読み取りテスト').click()
  await expect(dialog(p)).toContainText('画面の発言と会話を識別できました')
  await dialog(p).locator('summary').click()
  await expect(dialog(p)).toContainText('メッセージ領域')
  await expect(dialog(p)).not.toContainText('鈴木 遥')
  await expect(dialog(p)).not.toContainText('移行計画')
  await modal(p, 'Teams に戻る').click()
  await button(p, '表示中の会話を登録').click()
  await expect(dialog(p)).toContainText('開発定例')
  await dialog(p)
    .getByRole('switch', { name: /会議チャットとして登録/ })
    .check()
  await modal(p, '登録して取り込む').click()
  await expect(p.locator('.details')).toContainText('移行計画')
  const draft = p.getByRole('textbox', { name: '返信案' })
  await draft.fill('金曜日の作業について確認します。')
  await button(p, 'Teams で開く').first().click()
  await expect(p.locator('.fixture')).toContainText('開発定例')
  await button(p, '一覧に戻る').click()
  await expect(draft).toHaveValue('金曜日の作業について確認します。')
  await p.locator('.lineaction').first().click()
  await expect(dialog(p).locator('input[type=date]')).toHaveValue('2025-05-15')
  await modal(p, 'TODO を登録').click()
  await expect(p.locator('.details')).toContainText('2025/05/15 17:00')
  await nav(p, '確認する会話').click()
  await dialog(p)
    .getByRole('button', { name: /開発定例/ })
    .click()
  await modal(p, 'まとめから今すぐ取得').click()
  await expect(dialog(p)).toContainText('議事録を保存しました。')
  await p.keyboard.press('Escape')
  await nav(p, '議事録').click()
  await expect(p.locator('.md')).toContainText('障害時の連絡担当は未定です')
  await expect(p.locator('.filename')).toContainText('2025-05-14_0930_開発定例.md')
  await button(p, '文字起こしを取り込む').click()
  await p.locator('input[type=file]').setInputFiles('tests/fixtures/meeting.vtt')
  await dialog(p).getByLabel('会議名').fill('別の会議')
  await modal(p, '議事録を作成して保存').click()
  await expect(p.locator('.details h2')).toHaveText('別の会議')
})
