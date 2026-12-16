// Local-only development viewer. Never included in the desktop binary.
import { randomBytes } from 'node:crypto'
import { createServer } from 'vite'
import { startFixture } from './fixture.mjs'
const fixture = await startFixture()
const token = randomBytes(24).toString('hex')
const port = 1436
const address = '127.0.0.1:' + port
const vite = await createServer({
  server: { port, host: '127.0.0.1', strictPort: true, cors: false },
  plugins: [
    {
      name: 'offline-lab',
      transformIndexHtml() {
        return [{ tag: 'meta', attrs: { name: 'assist-lab', content: token }, injectTo: 'head' }]
      },
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.headers.host !== address) {
            res.writeHead(403)
            res.end()
            return
          }
          next()
        })
        server.middlewares.use('/__lab', async (req, res) => {
          if (
            req.method !== 'POST' ||
            req.headers.origin !== 'http://' + address ||
            req.headers['x-assist-lab'] !== token
          ) {
            res.writeHead(403)
            res.end()
            return
          }
          res.setHeader('Content-Type', 'application/json')
          res.setHeader('Cache-Control', 'no-store')
          try {
            const parts = []
            let length = 0
            for await (const bytes of req) {
              length += bytes.length
              if (length > 16 * 1024 * 1024) throw new Error('試験データが大きすぎます。')
              parts.push(bytes)
            }
            const request = JSON.parse(Buffer.concat(parts).toString())
            if (request.op === 'fixture') {
              // Simulated conversation selector, no arbitrary evaluation or URLs.
              if ([0, 1].includes(request.select))
                await fixture.page.locator('nav button').nth(request.select).click()
              const data = await fixture.page.evaluate(() => ({
                title: document.querySelector('h2').textContent,
                options: [...document.querySelectorAll('nav button')].map((e) => e.textContent),
                messages: [...document.querySelectorAll('article')].map((e) => ({
                  author: e.querySelector('span').textContent,
                  text: e.querySelector('div').textContent,
                  liked: e.querySelector('button').getAttribute('aria-pressed') === 'true',
                })),
              }))
              res.end(JSON.stringify({ result: data }))
              return
            }
            // Only allow the disconnected model in the viewer. Model integration
            // tests start a separate local mock, not an arbitrary service.
            if (request.op === 'probe' || (request.op === 'config' && request.config?.endpoint))
              throw new Error('試験画面では AI API に接続できません。')
            const result = await fixture.call(request)
            res.end(JSON.stringify({ result }))
          } catch (error) {
            res.end(JSON.stringify({ error: String(error.message) }))
          }
        })
      },
    },
  ],
})
await vite.listen()
vite.printUrls()
async function finish() {
  await vite.close()
  await fixture.close()
}
process.once('SIGINT', finish)
process.once('SIGTERM', finish)
