import { test, expect } from '@playwright/test'
import { startFixture } from '../tools/fixture.mjs'

test('Check mode uses only aggregate results and never activates a conversation or writes to it', async ({
  page: ui,
}) => {
  const f = await startFixture({ check: true })
  try {
    // Render the actual restricted UI with its own, isolated Rust session.
    await ui.route('**/__lab', async (route) => {
      const req = route.request().postDataJSON()
      try {
        await route.fulfill({ json: { result: await f.call(req) } })
      } catch (e) {
        await route.fulfill({ json: { error: String(e.message) } })
      }
    })
    await ui.goto('/')
    await expect(ui.locator('.check-start')).toContainText('テスト専用')
    await expect(ui.locator('aside')).toHaveCount(0)
    await ui.keyboard.press('Control+n')
    await ui.keyboard.press('Control+k')
    await expect(ui.getByRole('dialog')).toHaveCount(0)
    expect(f.events).toEqual([])
    await ui.getByRole('button', { name: 'Teams を開く' }).click()
    await expect(ui.getByText('表示中の会話を登録')).toHaveCount(0)
    const button = ui.getByRole('button', { name: '読み取りテスト', exact: true })
    const d = ui.getByRole('dialog')
    const before = await f.page.locator('body').innerHTML()
    await button.click()
    await expect(d).toContainText('画面の発言と会話を識別できました')
    await expect(d.locator('.main-counts')).toContainText('3 件')
    await expect(d).not.toContainText(/鈴木|テスト株式会社|開発定例|移行計画|fixture@thread/)
    expect(await f.page.locator('body').innerHTML()).toBe(before)
    const report = await f.call({ op: 'diagnose' })
    expect(Object.values(report).every(Number.isInteger)).toBe(true)
    expect(report).toMatchObject({
      accountKnown: 1,
      keyKnown: 1,
      titleKnown: 1,
      stable: 3,
      messages: 3,
      authors: 3,
      timestamps: 3,
      conflict: 0,
      partial: 0,
      end: 1,
    })
    await d.getByText('Teams に戻る').click()
    await f.page.locator('h2').evaluate((el) => (el.textContent = '見出しを変更'))
    await button.click()
    await expect(d).toContainText('一覧と見出しが一致しません')
    await ui.keyboard.press('Escape')
    await f.page.locator('main').evaluate((el) => (el.hidden = true))
    await button.click()
    await expect(d).toContainText('発言を読み取れませんでした')
    await d.getByText('手順に戻る').click()
    await expect(ui.locator('.check-start')).toBeVisible()
    expect(f.events).toEqual(['diagnose', 'diagnose', 'diagnose', 'diagnose'])
    const state = await f.call({ op: 'state' })
    expect(state.w.sources).toEqual([])
    expect(state.w.audit).toEqual([])
    expect(state.w.deliveries).toEqual([])
    expect(state.w.last_sync).toBe(0)
    expect(await f.page.evaluate(() => window.sent)).toEqual([])
  } finally {
    await f.close()
  }
})
test('An incomplete read reports missing metadata without including any message data', async () => {
  const f = await startFixture({ check: true })
  try {
    await f.call({ op: 'teams', visible: true })
    await f.page.evaluate(() => {
      document.querySelector('header').remove()
      document.querySelector('article').removeAttribute('data-message-id')
      document.querySelector('article time').remove()
      document.querySelector('article span').remove()
      document.querySelector('article div').textContent = 'private'.repeat(2100)
    })
    const counts = await f.call({ op: 'diagnose' })
    expect(counts).toMatchObject({
      messages: 3,
      stable: 2,
      timestamps: 2,
      authors: 2,
      partial: 1,
      accountKnown: 0,
      keyKnown: 1,
    })
    expect(JSON.stringify(counts)).not.toMatch(/private|19:|@thread|http|鈴木|遥|田中|資料/)
    await f.page.evaluate(() => {
      const pw = document.createElement('input')
      pw.type = 'password'
      document.body.append(pw)
    })
    await expect(f.call({ op: 'diagnose' })).rejects.toThrow(/サインイン/)
    expect(f.events).toEqual(['diagnose', 'diagnose'])
  } finally {
    await f.close()
  }
})
