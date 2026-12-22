import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = (file) => readFileSync(join(root, 'tests/fixtures', file), 'utf8')
const chromiumPath =
  process.env.ASSIST_CHROMIUM ||
  (!process.env.CI && existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
const origin = 'https://teams.microsoft.com/v2/'

export async function startFixture({ check = false } = {}) {
  const bin = join(
    resolve(process.env.CARGO_TARGET_DIR || join(root, 'src-tauri/target')),
    'debug',
    'assist-lab' + (process.platform === 'win32' ? '.exe' : ''),
  )
  if (!existsSync(bin)) throw new Error('Run npm run build:lab first')
  const browser = await chromium.launch({ headless: true, executablePath: chromiumPath })
  const context = await browser.newContext({
    locale: 'ja-JP',
    serviceWorkers: 'block',
    timezoneId: 'Asia/Tokyo',
  })
  // An exact URL is fulfilled locally so that the real origin check remains
  // in use. No request in this browser context can reach the network.
  await context.route('**/*', (route) =>
    route.request().url() === origin
      ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: read('teams.html') })
      : route.abort(),
  )
  const page = await context.newPage()
  await page.goto(origin)
  const session = await context.newCDPSession(page)
  const processLab = spawn(bin, check ? ['--check-teams'] : [], { stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = createInterface({ input: processLab.stdout })[Symbol.asyncIterator]()
  const receive = async () => {
    const r = await lines.next()
    if (r.done) throw new Error('The lab process stopped.')
    return JSON.parse(r.value)
  }
  const send = (x) => processLab.stdin.write(JSON.stringify(x) + '\n')
  const ready = await receive()
  if (ready.event !== 'ready') throw new Error('Lab initialization failed')
  const events = []
  async function exchange(req) {
    send(req)
    for (;;) {
      const packet = await receive()
      if (!packet.event) {
        if (packet.error) throw new Error(packet.error)
        return packet.result
      }
      try {
        if (packet.event === 'evaluate') {
          const args = JSON.parse(packet.expression.slice(packet.expression.lastIndexOf('\n(') + 2, -1))
          events.push(args.op)
          const result = await session.send('Runtime.evaluate', {
            expression: packet.expression,
            returnByValue: true,
            userGesture: args.op !== 'observe',
            awaitPromise: false,
            silent: true,
            timeout: 6500,
          })
          if (result.exceptionDetails) throw new Error('Fixture DOM exception')
          send({ result: result.result.value })
        } else if (packet.event === 'begin') {
          await page.evaluate(() => {
            window.fakeDownload = false
          })
          send({ result: true })
        } else if (packet.event === 'download') {
          const got = await page.evaluate(() => window.fakeDownload)
          send({ result: got ? read('meeting.vtt') : null })
        } else throw new Error('Unsupported event')
      } catch {
        send({ error: 'fixture' })
      }
    }
  }
  let queue = Promise.resolve()
  return {
    page,
    events,
    call(req) {
      const result = queue.then(() => exchange(req))
      queue = result.catch(() => {})
      return result
    },
    async close() {
      processLab.stdin.end()
      await browser.close()
    },
  }
}
