// Simulate a sync arriving while the user is entering a task. Both the
// renderer and the background call use the actual Rust service and local CDP.
import { test, expect } from '@playwright/test'
import { startFixture } from '../tools/fixture.mjs'

async function openWithConversation(f, p) {
  const before = await f.call({ op: 'state' })
  await f.call({ op: 'config', config: { ...before.w.config, user: '鈴木 遥', aliases: ['鈴木'] } })
  await f.call({ op: 'teams', visible: true })
  const { identity } = await f.call({ op: 'inspect' })
  await f.call({ op: 'register', identity, enabled: true })
  await p.route('**/__lab', async (route) => {
    const operation = route.request().postDataJSON()
    try {
      await route.fulfill({ json: { result: await f.call(operation) } })
    } catch (e) {
      await route.fulfill({ json: { error: String(e.message) } })
    }
  })
  await p.goto('/')
}

test('Return to the same review snapshot and filter without swallowing arrivals during task entry', async ({
  page: p,
}) => {
  const f = await startFixture()
  try {
    await f.page.evaluate(() => {
      for (let i = 0; i < 34; i++) window.addMessage('広報', '社内報 第' + i + '号を発行しました。')
    })
    await openWithConversation(f, p)
    await p.locator('.day-shortcut').first().click()
    const panel = p.getByRole('dialog')
    const other = panel.locator('.change-filter').getByRole('button', { name: /^その他/ })
    await other.click()
    const rows = panel.locator('.review-row')
    await expect(rows).toHaveCount(25)
    await panel.getByText('さらに表示').click()
    await expect(rows).toHaveCount(35)
    const target = rows.filter({ hasText: '社内報 第0号' })
    await target.getByText('TODO に追加').click()
    await expect(panel.locator('.raw-ref')).toContainText('社内報 第0号')
    await f.page.evaluate(() => window.addMessage('広報', 'この発言は登録中に到着しました。'))
    await f.call({ op: 'sync' })
    await panel.getByLabel('作業名').fill('社内報を読む')
    await panel.getByRole('button', { name: 'TODO を登録', exact: true }).click()
    await expect(other).toHaveAttribute('aria-pressed', 'true')
    await expect(target).toBeInViewport()
    await expect(rows).toHaveCount(35)
    await expect(panel).toContainText('新着・編集が 1 件あります')
    await expect(panel).not.toContainText('この発言は登録中に到着しました。')
    await panel.getByRole('button', { name: /表示中の 35 件/ }).click()
    await expect(panel).toContainText('35 件をアプリ内で確認済みにしました')
    const saved = await f.call({ op: 'state' })
    expect(saved.review_count).toBe(2)
    expect(saved.w.sources[0].messages.at(-1).review).toBeTruthy()
    expect(saved.w.tasks).toHaveLength(1)
    expect(saved.w.tasks[0].title).toBe('社内報を読む')
    await panel.getByText('新着を表示').click()
    await expect(panel).toContainText('この発言は登録中に到着しました。')
    expect(f.events).not.toContain('send')
  } finally {
    await f.close()
  }
})

test('Startup preference survives reloads and keyword search reaches raw messages beyond the first hundred', async ({
  page: p,
}) => {
  const f = await startFixture()
  try {
    await f.page.evaluate(() => {
      for (let i = 1; i <= 108; i++) window.addMessage('広報', '社内報 第' + i + '号を発行しました。')
    })
    await openWithConversation(f, p)
    await expect(p.locator('.day-main')).toBeVisible()
    await p.keyboard.press('Control+k')
    const panel = p.getByRole('dialog')
    await panel.getByRole('combobox').fill('社内報　広報')
    await panel.getByRole('button', { name: /^原文/ }).click()
    const rows = panel.getByRole('option')
    await expect(rows).toHaveCount(50)
    await panel.getByText('さらに表示', { exact: false }).click()
    await expect(rows).toHaveCount(100)
    await panel.getByText('さらに表示', { exact: false }).click()
    await expect(rows).toHaveCount(108)
    await rows.last().click()
    await expect(panel.locator('.msg.last')).toContainText('社内報')
    await p.keyboard.press('Escape')
    await p.locator('aside').getByTitle('設定', { exact: true }).click()
    await panel.getByRole('switch', { name: /起動時に/ }).uncheck()
    await panel.getByRole('button', { name: '設定を保存' }).click()
    await expect(panel).toHaveCount(0)
    await p.reload()
    await expect(p.locator('.qtitle')).toContainText('要返信')
    await expect(p.locator('.day-main')).toHaveCount(0)
    expect(f.events).not.toContain('send')
  } finally {
    await f.close()
  }
})
