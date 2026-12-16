import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import '../docs/build-guide.mjs'

test('The packaged offline guide opens every screenshot and preserves both sample files', async ({
  page,
  context,
}) => {
  const requests = [],
    errors = []
  page.on('request', (req) => requests.push(req.url().slice(0, 80)))
  page.on('pageerror', (error) => errors.push(error.message))
  await context.setOffline(true)
  await page.setContent(readFileSync('artifacts/Teams-Assist-Guide.html', 'utf8'))
  const section = page.locator('article:visible')
  await expect(section).toHaveId('today')
  await expect(page.locator('nav a')).toHaveCount(13)
  for (let i = 0; i < 12; i++) {
    const id = await section.getAttribute('id')
    const image = section.locator('.shot img')
    expect(await image.evaluate((el) => [el.naturalWidth, el.naturalHeight])).toEqual([1440, 950])
    await image.click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.keyboard.press('ArrowRight')
    await expect(section).not.toHaveId(id)
  }
  await expect(section).toHaveId('example')
  for (const [index, path] of [
    'tests/fixtures/meeting.vtt',
    'docs/examples/2025-05-14_0930_Sample.md',
  ].entries()) {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('a[download]').nth(index).click(),
    ])
    expect(readFileSync(await download.path()).equals(readFileSync(path))).toBe(true)
  }
  await page.keyboard.press('ArrowLeft')
  await expect(section).toHaveId('check-results')
  await page.locator('nav a').first().click()
  await expect(section).toHaveId('today')
  for (const [width, height] of [
    [960, 650],
    [390, 825],
    [1440, 950],
  ]) {
    await page.setViewportSize({ width, height })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
  expect(errors).toEqual([])
  expect(requests).toEqual([])
})
