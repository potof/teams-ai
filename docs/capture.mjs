// Run from the repository root after npm run build:lab. Uses only the
// local viewer and fictional fixtures. Never launch a user's browser profile.
import { chromium, expect } from '@playwright/test'
import { existsSync } from 'node:fs'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { startFixture } from '../tools/fixture.mjs'

const server = spawn(process.execPath, ['tools/lab.mjs'], { stdio: ['ignore', 'pipe', 'inherit'] })
let browser, check
try {
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (chunk) => {
      if (chunk.toString().includes('1436')) resolve()
    })
    server.once('exit', () => reject(new Error('The offline viewer could not be started.')))
    server.once('error', reject)
  })
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.ASSIST_CHROMIUM || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined),
  })
  const p = await browser.newPage({
    viewport: { width: 1440, height: 950 },
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(12000)
  const button = (name, root = p) => root.getByRole('button', { name, exact: true })
  const nav = (name) => p.locator('aside').getByTitle(name, { exact: true }).click()
  const d = p.getByRole('dialog')
  async function shot(name) {
    await p.mouse.move(950, 10)
    await p.evaluate(() => document.fonts.ready)
    await p.screenshot({ path: 'docs/screenshots/' + name + '.png', animations: 'disabled' })
    console.log(name)
  }
  await p.goto('http://127.0.0.1:1436/')
  await expect(p.locator('.welcome')).toBeVisible()
  await button('サンプルを試す').click()
  await expect(p.locator('.day-main .mint strong')).toHaveText('5')
  await shot('today')
  await p.locator('.day-main .mint').click()
  await d.getByLabel('検証環境の使用可否を連絡する').check()
  await d.getByLabel('検証対象の一覧を見直す').check()
  await shot('candidates')
  await p.keyboard.press('Escape')
  await p.locator('.day-shortcut').first().click()
  await expect(d.locator('.review-row')).toHaveCount(9)
  await shot('unreviewed')
  await d.locator('.review-row').filter({ hasText: '検証環境' }).first().getByText('TODO に追加').click()
  await expect(d.locator('.raw-ref')).toBeVisible()
  await d.getByRole('switch').check()
  await shot('from-message')
  await button('キャンセル', d).click()
  await p.keyboard.press('Escape')
  await p.locator('.reply-day').first().click()
  await expect(p.locator('.details h2')).toHaveText('移行計画の共有時間について')
  await shot('inbox')
  await p.keyboard.press('Control+k')
  await d.getByRole('combobox').fill('移行計画')
  await expect(d).toContainText('開発定例')
  await shot('search')
  await p.keyboard.press('Escape')
  await button('送信内容を確認').click()
  await expect(d).toContainText('投稿の最終確認')
  await shot('approval')
  await button('キャンセル', d).click()
  await expect(d).toHaveCount(0)
  for (const [view, file, title] of [
    ['自分の TODO', 'tasks', '移行計画を更新して共有する'],
    ['相手待ち', 'waiting', 'テスト結果の最終確認'],
    ['議事録', 'minutes', '開発定例'],
  ]) {
    await nav(view)
    await p.locator('.rowitem').filter({ hasText: title }).first().click()
    await expect(p.locator('.details h2')).toContainText(title)
    await shot(file)
  }

  // Isolate the restricted test from the sample and use the same offline CDP
  // document as tests/diagnostic.spec.mjs. No authentication or Teams network.
  check = await startFixture({ check: true })
  await p.route('**/__lab', async (route) => {
    const result = await check.call(route.request().postDataJSON())
    await route.fulfill({ json: { result } })
  })
  await p.reload()
  await expect(p.locator('.check-start')).toBeVisible()
  await shot('check-start')
  await button('Teams を開く').click()
  await button('読み取りテスト').click()
  await expect(d).toContainText('画面の発言と会話を識別できました')
  await d.locator('summary').click()
  await shot('check-results')
  expect(check.events).toEqual(['diagnose'])
} finally {
  if (browser) await browser.close()
  if (check) await check.close()
  if (server.exitCode === null) {
    server.kill('SIGTERM')
    await once(server, 'exit')
  }
}
