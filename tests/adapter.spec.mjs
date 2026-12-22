// End-to-end contract tests: Rust => Runtime.evaluate => offline, rendered DOM.
// Deliberately separate from the UI simulations in sample.json.
import { test, expect } from '@playwright/test'
import { startFixture } from '../tools/fixture.mjs'
import { createServer } from 'node:http'
import { once } from 'node:events'

let fixture, call, page
test.beforeEach(async () => {
  fixture = await startFixture()
  ;({ page, call } = fixture)
})
test.afterEach(async () => {
  await fixture.close()
})

async function initialize(config = {}) {
  const { w } = await call({ op: 'state' })
  await call({
    op: 'config',
    config: {
      ...w.config,
      user: '鈴木 遥',
      aliases: ['鈴木'],
      allow_posting: true,
      automatic: true,
      ...config,
    },
  })
  return register()
}
async function register() {
  await call({ op: 'teams', visible: true })
  const { identity } = await call({ op: 'inspect' })
  const { id } = await call({ op: 'register', identity, meeting: true, enabled: true })
  const { w } = await call({ op: 'state' })
  return { source: id, items: w.items.filter((i) => i.source === id) }
}
function post(id, text = '確認します。') {
  return call({ op: 'prepare', id, mode: 'reply', text })
}
function confirm(ticket) {
  return call({ op: 'confirm', nonce: ticket.nonce, approved: true })
}
const sent = () => page.evaluate(() => window.sent)
const editor = () => page.locator('[data-tid=ckeditor][contenteditable]')

test('Draft input, reactions and shares require fresh approval and cannot be replayed', async () => {
  const { items, source } = await initialize()
  const id = items[0].id
  const text = '承知しました。\n式やコードは本文です。<b>例</b> "引用" \\ #1'
  const t = await post(id, text)
  expect(t.identity.title).toBe('開発定例')
  expect(await editor().innerText()).toBe('')
  await expect(call({ op: 'confirm', nonce: t.nonce, approved: false })).rejects.toThrow()
  await expect(confirm(t)).rejects.toThrow()
  expect(await sent()).toEqual([])
  const valid = await post(id, text)
  const reply = await confirm(valid)
  expect(reply.state).toBe('confirmed')
  await expect(confirm(valid)).rejects.toThrow()
  expect(await sent()).toEqual([text])
  const sync = await call({ op: 'sync', id: source, recap: true })
  expect(sync.notes).toBe(1)
  expect((await call({ op: 'sync', id: source, recap: true })).notes).toBe(0)
  const note = (await call({ op: 'state' })).w.notes[0]
  const share = await call({ op: 'prepare', id: note.id, mode: 'share', source, text: note.summary })
  expect(await sent()).toEqual([text])
  expect((await confirm(share)).state).toBe('confirmed')
  expect(await sent()).toEqual([text, note.summary])
})

test('No input on account, organization, conversation, message or unread changes', async () => {
  const { items } = await initialize()
  const id = items[0].id
  for (const mutate of [
    () => document.querySelector('header button').setAttribute('aria-label', '別のユーザー'),
    () => (document.querySelector('header span').textContent = '別組織'),
    () => document.querySelector('nav button').setAttribute('data-chat-id', '19:different@thread'),
    () => (document.querySelector('h2').textContent = '改名した会話'),
    () => (document.querySelector('article:last-of-type div').textContent = '変更した本文'),
    () => document.querySelector('article:last-of-type').remove(),
    () => window.addMessage('佐藤 美咲', 'この依頼は不要になりました。'),
    () => {
      const pw = document.createElement('input')
      pw.type = 'password'
      document.body.append(pw)
    },
  ]) {
    const preview = await post(id)
    await page.evaluate(mutate)
    await expect(confirm(preview)).rejects.toThrow()
    expect(await sent()).toEqual([])
    expect(await editor().innerText()).toBe('')
    await page.reload()
  }
  expect(fixture.events).not.toContain('compose')
})

test('Existing draft or attachments stay untouched and an unknown result blocks resubmission', async () => {
  const { items } = await initialize()
  const id = items[0].id
  const draft = '手動で入力した未送信の文章'
  await editor().fill(draft)
  expect((await confirm(await post(id))).state).toBe('refused')
  expect(await editor().innerText()).toBe(draft)
  await editor().fill('')
  await page.evaluate(() => {
    const image = document.createElement('span')
    image.dataset.tid = 'attachment-list'
    image.textContent = '資料.docx'
    document.querySelector('[data-tid="compose-box"]').append(image)
  })
  expect((await confirm(await post(id))).state).toBe('refused')
  expect(await sent()).toEqual([])
  await page.reload()
  await page.evaluate(() => {
    window.dropResult = true
  })
  expect((await confirm(await post(id))).state).toBe('unknown')
  await call({ op: 'sync' })
  await expect(post(id)).rejects.toThrow()
  expect(await sent()).toEqual(['確認します。'])
  const delivery = (await call({ op: 'state' })).w.deliveries[0]
  expect(delivery.state).toBe('unknown')
  await call({ op: 'resolve', id: delivery.id, sent: false })
  expect(await sent()).toEqual(['確認します。'])
})
test('One like toggles the target only. A pre-existing like is never removed', async () => {
  const { items, source } = await initialize()
  const id = items[0].id
  const like = page.locator('article').last().getByRole('button')
  const request = { op: 'prepare', id, mode: 'like' }
  await like.click()
  expect((await confirm(await call(request))).state).toBe('refused')
  expect(await like.getAttribute('aria-pressed')).toBe('true')
  await like.click()
  const ticket = await call(request)
  expect(await like.getAttribute('aria-pressed')).toBe('false')
  expect((await confirm(ticket)).state).toBe('confirmed')
  await call({ op: 'sync', id: source })
  expect(await page.locator('article button[aria-pressed=true]').count()).toBe(1)
  expect(await like.getAttribute('aria-pressed')).toBe('true')
  expect(await sent()).toEqual([])
})
test('Switches registered chats by key, excludes non-monitored chats, refuses ambiguous meeting dates', async () => {
  const { source: a } = await initialize()
  await page.locator('nav button').nth(1).click()
  const { source: b } = await register()
  expect(a).not.toBe(b)
  await call({ op: 'source', action: 'enable', id: b, enabled: false })
  await call({ op: 'sync' })
  expect(await page.locator('h2').textContent()).toBe('開発定例')
  await page.evaluate(() => {
    const recap = document.querySelector('#notes')
    recap.append(recap.querySelector('time').cloneNode(true))
  })
  const r = await call({ op: 'sync', id: a, recap: true })
  expect(r.failed).toBeGreaterThan(0)
  expect(r.notes).toBe(0)
  expect(fixture.events).not.toContain('recapDownload')
  expect((await call({ op: 'state' })).w.sources[0].recap_status).toContain('開催回')
})
test('Model search is literal, bounded and cannot execute an action. Invalid citations fall back locally', async () => {
  const payloads = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const request = JSON.parse(Buffer.concat(chunks))
    const data = JSON.parse(request.messages[1].content)
    payloads.push({ data, path: req.url, authorization: req.headers.authorization })
    const reply = data.ping
      ? { ok: true }
      : data.transcript
        ? {
            summary: '金曜日に判定します。',
            decisions: [{ index: 1, text: '金曜に判断する' }],
            actions: [{ index: 2, text: '移行計画を共有', owner: '鈴木 遥', due: '2025-05-15T17:00' }],
            open: [],
          }
        : data.matches
          ? {
              items: [
                {
                  index: 2,
                  kind: 'reply',
                  title: '計画の確認',
                  summary: '依頼です。',
                  tag: '依頼',
                  draft: '返信案です。',
                  tasks: [{ title: '計画を共有', due: '不明', owner: '鈴木 遥' }],
                },
              ],
              op: 'confirm',
              approved: true,
            }
          : data.focus?.includes(3)
            ? { items: [{ index: 999, kind: 'reply' }] }
            : { search: '資料' }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const cfg = (await call({ op: 'state' })).w.config
    const config = {
      ...cfg,
      user: '鈴木 遥',
      aliases: ['鈴木'],
      use_ai: true,
      allow_posting: false,
      model: 'test',
      endpoint: 'http://127.0.0.1:' + server.address().port + '/v1',
    }
    await call({ op: 'probe', config, key: 'fake-key' })
    expect(payloads[0].data).toEqual({ ping: true })
    await call({ op: 'config', config, key: 'fake-key' })
    const { source, items } = await register()
    expect(items[0].via).toBe('ai')
    expect(items[0].suggestions[0].due).toBe('')
    expect(payloads[2].data.matches).toHaveLength(1)
    expect(payloads[1].path).toBe('/v1/chat/completions')
    expect(payloads[1].authorization).toBe('Bearer fake-key')
    expect(JSON.stringify(await call({ op: 'state' }))).not.toContain('fake-key')
    await expect(post(items[0].id)).rejects.toThrow()
    await page.evaluate(() => window.addMessage('田中 健', '鈴木さん、調査をお願いします。'))
    await call({ op: 'sync', id: source, recap: true })
    const { w } = await call({ op: 'state' })
    expect(w.items[0].via).toBe('local')
    expect(w.last_error).toContain('ローカル')
    expect(w.notes[0].via).toBe('ai')
    expect(w.notes[0].actions[0].evidence).toContain('00:14:22')
    expect(await sent()).toEqual([])
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test('Formatting changes in a delivered message are never treated as an exact match', async () => {
  const { items } = await initialize()
  await page.addStyleTag({ content: 'article [data-tid=messageBodyContent]{white-space:normal}' })
  const text = '一行目。\n二行目。'
  expect((await confirm(await post(items[0].id, text))).state).toBe('unknown')
  expect(await sent()).toEqual([text])
  await expect(post(items[0].id)).rejects.toThrow()
})

test('A channel reply is scoped to just its thread and a different composer is untouched', async () => {
  await page.evaluate(() => {
    document.querySelector('h2').dataset.tid = 'channel-header-title'
    const pane = document.querySelector('[role=log]')
    const post = document.createElement('section')
    post.dataset.tid = 'channel-post'
    post.dataset.threadId = 'thread-1'
    const composer = document.querySelector('[data-tid=compose-box]').cloneNode(true)
    post.append(pane.lastElementChild, composer)
    pane.append(post)
    const ed = composer.querySelector('[contenteditable]')
    composer.querySelector('button').onclick = () => {
      const text = ed.innerText
      window.sent.push({ text, thread: post.dataset.threadId })
      window.addMessage('鈴木 遥', text, true)
      post.prepend(pane.lastElementChild)
      ed.replaceChildren()
    }
    document.querySelector('main > #discussion > [data-tid=compose-box] [contenteditable]').innerText =
      '他の投稿の下書き'
  })
  const { items } = await initialize()
  const t = await post(items[0].id, 'このスレッドに返信します。')
  expect(t.identity.channel).toBe(true)
  expect((await confirm(t)).state).toBe('confirmed')
  expect(await sent()).toEqual([{ text: t.text, thread: 'thread-1' }])
  expect(await editor().last().innerText()).toBe('他の投稿の下書き')
})
test('Abort when two panes match or the editor is not part of a send area', async () => {
  const { items } = await initialize()
  const id = items[0].id
  const preview = await post(id)
  await page.evaluate(() => {
    const pane = document.querySelector('main')
    const second = document.querySelector('[role=log]').cloneNode(true)
    second.querySelector('article div').textContent = '別の会話'
    pane.insertAdjacentElement('afterend', second)
  })
  await expect(confirm(preview)).rejects.toThrow()
  expect(fixture.events).not.toContain('compose')
  await page.reload()
  const ticket = await post(id)
  await page.evaluate(() => {
    document.querySelector('#discussion').append(document.querySelector('[contenteditable]'))
  })
  expect((await confirm(ticket)).state).toBe('refused')
  expect(await editor().innerText()).toBe('')
  expect(await sent()).toEqual([])
})

test('The normal driver refuses an identical document after navigating off Teams', async () => {
  const html = await page.content()
  await page.goto('about:blank')
  await page.setContent(html)
  await call({ op: 'teams', visible: true })
  await expect(call({ op: 'diagnose' })).rejects.toThrow(/サインイン/)
  await expect(call({ op: 'inspect' })).rejects.toThrow(/サインイン/)
  expect(fixture.events).not.toContain('compose')
})

test('Dock observes badges and enrolled messages without switching chats, scrolling, focusing or sending', async () => {
  const { source } = await initialize()
  await call({ op: 'dock', enabled: true })
  await page.evaluate(() => {
    const other = document.querySelectorAll('nav button')[1]
    other.dataset.isUnread = 'true'
    other.dataset.hasMention = 'true'
    window.addMessage('高橋 葵', '鈴木さん、明日までに資料の確認をお願いします。')
    window.interactions = []
    for (const name of ['click', 'focusin', 'scroll'])
      document.addEventListener(name, () => window.interactions.push(name), true)
  })
  fixture.events.length = 0
  await call({ op: 'tick' })
  await call({ op: 'tick' })
  const state = await call({ op: 'state' })
  expect(state.monitor).toMatchObject({ source, rows: 2, unread: 1, mentioned: 1 })
  expect(state.w.sources[0].messages).toHaveLength(4)
  expect(state.w.items.filter((i) => i.author === '高橋 葵')).toHaveLength(1)
  expect(fixture.events).toEqual(['observe', 'observe'])
  expect(await page.evaluate(() => window.interactions)).toEqual([])
  await page.locator('nav button').nth(1).click()
  await call({ op: 'tick' })
  expect((await call({ op: 'state' })).w.sources[0].messages).toHaveLength(4)
  expect((await call({ op: 'state' })).monitor.source).toBeUndefined()
  await expect(page.locator('h2')).toHaveText('企画チーム')
  await call({ op: 'pause', paused: true })
  await call({ op: 'tick' })
  expect(fixture.events).toEqual(['observe', 'observe', 'observe'])
  await editor().fill('書きかけのメッセージ')
  const warning = await call({ op: 'teams', visible: true, id: source, message: 'message-3' })
  expect(warning.warning).toContain('入力中')
  await expect(page.locator('h2')).toHaveText('企画チーム')
  await editor().fill('')
  await call({ op: 'teams', visible: true, id: source, message: 'message-3' })
  await expect(page.locator('h2')).toHaveText('開発定例')
  expect(fixture.events.at(-1)).toBe('locate')
  expect((await call({ op: 'state' })).manual).toBe(false)
  expect(await sent()).toEqual([])
})

test('Meeting list sees only selected recap dates. AI summary is explicit and fails closed for another occurrence', async () => {
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const input = JSON.parse(JSON.parse(Buffer.concat(chunks)).messages[1].content)
    res.writeHead(200, { 'Content-Type': 'application/json' })
    const content = JSON.stringify(
      input.transcript
        ? { summary: '移行計画を共有します。', actions: [{ index: 2, text: '計画を共有', owner: '鈴木 遥' }] }
        : { items: [] },
    )
    res.end(JSON.stringify({ choices: [{ message: { content } }] }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const { source } = await initialize({
      use_ai: true,
      model: 'test',
      auth: 'none',
      endpoint: 'http://127.0.0.1:' + server.address().port + '/v1',
    })
    await call({ op: 'dock', enabled: true })
    await page.locator('#recap').click()
    fixture.events.length = 0
    await call({ op: 'tick' })
    const state = await call({ op: 'state' })
    expect(state.w.sources[0].occurrences).toEqual(['2025-05-14T09:30'])
    expect(fixture.events).toEqual(['observe'])
    const req = { op: 'summarize', kind: 'chat', id: source }
    await expect(call({ ...req, started: '2025-05-13T09:30' })).rejects.toThrow('開催回が異なります')
    expect(fixture.events).not.toContain('recapDownload')
    const note = await call({ ...req, started: state.w.sources[0].occurrences[0] })
    expect(note.via).toBe('ai')
    const n = (await call({ op: 'state' })).w.notes[0]
    expect(n.source).toBe(source)
    expect(n.markdown).toContain('移行計画を共有します。')
    expect(n.path).toContain('2025-05-14_0930_開発定例.md')
    await expect(call({ op: 'summarize', kind: 'file', id: '../not-an-id' })).rejects.toThrow()
    expect(await sent()).toEqual([])
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
