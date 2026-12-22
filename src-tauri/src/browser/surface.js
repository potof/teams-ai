// Runs on the top-level Teams page, or an isolated offline diagnostic fixture. No auth,
// network, private framework state or page-wide data is read by this adapter.
// All accepted operations are defined by the Rust wrapper, never by a model.
function teamsSurface(allowed) {
  return (input) => {
    'use strict'
    const { op, s, names, expected, guard, target, text } = input
    // The Rust host supplies this guard as code, separately from the data.
    if (allowed !== true) return { error: 'origin' }
    if (document.querySelector('input[type="password"],input[autocomplete="one-time-code"]'))
      return { error: 'auth' }
    const tidy = (x) =>
      (x || '')
        .replace(/\u00a0/g, ' ')
        .replace(/[\u200B-\u200D\uFEFF]/g, '')
        .trim()
    const canon = (x) => tidy(x).replace(/\s/g, '').toLowerCase()
    const textOf = (e) => tidy(e?.innerText)
    const label = (e) => tidy(e?.getAttribute('aria-label') || e?.getAttribute('title') || textOf(e))
    const attr = (e, k) => tidy(e?.getAttribute(k))
    function visible(e) {
      if (!e?.isConnected || e.closest('[hidden],[inert],[aria-hidden="true"]')) return false
      const st = getComputedStyle(e)
      return st.display !== 'none' && st.visibility !== 'hidden' && e.getClientRects().length > 0
    }
    const find = (sel, root = document) =>
      sel && root ? [...root.querySelectorAll(sel)].filter(visible) : []
    const first = (sel, root = document) => find(sel, root)[0]
    const one = (nodes) => (nodes.length === 1 ? nodes[0] : null)
    const button = (r, re) => one(find(s.buttons, r).filter((b) => re.test(label(b))))
    const safeClick = (b) => {
      if (!b || !visible(b) || b.disabled || b.getAttribute('aria-disabled') === 'true') return false
      b.click()
      return true
    }
    if (op === 'loaded') return { ready: !!first(s.account) && !!(first(s.side) || first(s.title)) }
    // Diagnosis runs the same extraction as a normal read, inside this
    // document only. Every diagnostic exit returns fixed numeric counters.
    const counts =
      op === 'diagnose'
        ? {
            accountKnown: 0,
            titleKnown: 0,
            keyKnown: 0,
            conflict: 0,
            messages: 0,
            authors: 0,
            timestamps: 0,
            stable: 0,
            partial: 0,
            end: 0,
          }
        : null
    if (counts) {
      for (const name of [
        'account',
        'tenant',
        'title',
        'side',
        'pane',
        'body',
        'author',
        'time',
        'editor',
        'composer',
        'send',
        'like',
        'recap',
      ]) {
        try {
          counts[name] = find(s[name]).length
        } catch {
          counts[name] = -1
        }
      }
      if (Object.values(counts).includes(-1)) return { counts }
    }
    const titleEl = one(find(s.title).filter((e) => !e.closest(s.side) && !find(s.title, e).length))
    const title = (textOf(titleEl) || label(titleEl)).split('\n')[0].trim().slice(0, 180)
    const profile = one(find(s.account).filter((e) => !find(s.account, e).length))
    let account = (
      attr(profile, 'data-user-name') ||
      label(profile) ||
      attr(profile?.querySelector('img'), 'alt')
    )
      .replace(
        /\s*[,、]\s*(available|busy|away|offline|do not disturb|連絡可能|取り込み中|退席中|オフライン|応答不可).*$/i,
        '',
      )
      .trim()
      .slice(0, 260)
    const tenant = label(one(find(s.tenant))).slice(0, 200)
    if (
      /^(me|account|profile picture|user profile|アカウント|プロフィール画像|プロフィール|プロファイル画像|アカウント マネージャー)$/i.test(
        account,
      )
    )
      account = ''
    const keyOf = (e) => {
      const attributes = [
        'data-conversation-id',
        'data-channel-id',
        'data-chat-id',
        'data-thread-id',
        'data-item-id',
        'data-item-key',
        'data-entity-id',
      ]
      for (const a of attributes) {
        const id = attr(e, a)
        if (id && id.length < 400 && !/^\d{1,5}$/.test(id)) return a + ':' + id
      }
      const id = attr(e, 'id')
      if (/[@:]|[a-f\d-]{16,}/i.test(id) && id.length < 400) return 'id:' + id
      return ''
    }
    const side = find(s.side).filter((el) => !find(s.side, el).length)
    const selected = one(
      side.filter(
        (el) =>
          el.matches(
            '[aria-current="true"],[aria-current="page"],[aria-selected="true"],[data-is-selected="true"]',
          ) || el.querySelector('[aria-selected="true"], [aria-current="page"]'),
      ),
    )
    const panes = find(s.pane).filter((e) => find(s.body, e).length)
    const pane = one(panes.filter((el) => !panes.some((n) => n !== el && el.contains(n))))
    const selectedName = selected && textOf(first(s.sideTitle, selected)).split('\n')[0]
    const conflict = !!(selectedName && title && canon(selectedName) !== canon(title))
    const key = conflict ? '' : keyOf(selected) || keyOf(titleEl) || keyOf(pane)
    const identity = { account, tenant, title, key, channel: !!first(s.channel) }
    const matchAccount =
      expected && expected.account && account === expected.account && tenant === expected.tenant
    const match =
      matchAccount &&
      title === expected.title &&
      key === expected.key &&
      expected.channel === identity.channel
    // The passive path never activates a chat, scrolls, focuses or calls a
    // Teams API. Return badge counts only, never previews from other rows.
    let signals
    if (op === 'observe') {
      if (!account || (!side.length && !pane && !first(s.recap))) return { error: 'notReady' }
      let unread = 0,
        mentioned = 0
      for (const row of side) {
        const flag = attr(row, 'aria-label')
        const badge = (sel) => row.matches(sel) || !!first(sel, row)
        if (badge(s.unread) || /(?:^|[,、 ])(?:未読|unread)(?:$|[,、 ])/i.test(flag)) unread++
        if (badge(s.mentioned) || /自分宛てのメンション|あなたをメンション|mentioned you/i.test(flag))
          mentioned++
      }
      signals = { unread, mentioned, rows: side.length }
      const saved = input.allowed.find(
        (a) =>
          a.account === account &&
          a.tenant === tenant &&
          a.key &&
          a.key === key &&
          a.title === title &&
          a.channel === identity.channel,
      )
      if (!saved || conflict) return { signals }
      const recap = one(find(s.recap))
      const meetings = recap ? find(s.occurrence, recap) : find(s.meetingStart, pane)
      const stamps = meetings
        .slice(-50)
        .map((el) => attr(el, 'datetime') || attr(el, 'data-start-time') || textOf(el))
        .filter((t) => t && t.length <= 64)
      signals.meetingKey = key
      signals.stamps = stamps
      if (!pane) return { signals }
    }
    const draft = () =>
      find(s.editor).some((el) => textOf(el)) || find(s.composer).some((box) => first(s.extra, box))
    if (op === 'activate') {
      if (!matchAccount || !expected.key) return { error: 'account' }
      if (match) return { ok: true }
      if (draft()) return { error: 'draft' }
      const row = one(side.filter((el) => keyOf(el) === expected.key))
      const name = textOf(first(s.sideTitle, row))
      if (!row || (name && name !== expected.title)) return { error: 'notFound' }
      return safeClick(row) ? { ok: true } : { error: 'notFound' }
    }
    if (op === 'recapBack') {
      if (!matchAccount || key !== expected.key) return { error: 'wrongChat' }
      const b = button(document, /^(チャット|Chat)$/i)
      return safeClick(b) ? { ok: true } : { error: 'recapBack' }
    }
    if (op === 'recapDownload' || op === 'recapVtt' || op === 'recapCheck') {
      if (!matchAccount || key !== expected.key || !key) return { error: 'wrongChat' }
      const recap = one(find(s.recap))
      if (!recap) return { error: 'recapNotReady' }
      const occurrences = find(s.occurrence, recap)
      const stamp = one(
        occurrences
          .map((e) => attr(e, 'datetime') || attr(e, 'data-meeting-id') || textOf(e))
          .filter(Boolean),
      )
      if (!stamp || stamp.length > 180) return { error: 'occurrence' }
      if (op === 'recapCheck') return { ok: true, stamp }
      if (stamp !== input.stamp) return { error: 'occurrence' }
      if (op === 'recapDownload') {
        const download = one(find(s.transcriptDownload, recap))
        return safeClick(download) ? { ok: true } : { error: 'noTranscript' }
      }
      return safeClick(
        button(document, /^(?:ダウンロード\s*|Download\s*)?(?:WebVTT[^\n]{0,25}|\.?vtt|VTT\s*\(\.vtt\))$/i),
      )
        ? { ok: true }
        : { error: 'noFormat' }
    }
    if (counts) {
      counts.accountKnown = Number(!!account)
      counts.titleKnown = Number(!!title)
      counts.keyKnown = Number(!!key)
      counts.conflict = Number(conflict)
      if (!title || !pane) return { counts }
    }
    if (!title || !pane) return { error: 'notReady' }
    if (expected && !match) return { error: 'wrongChat' }
    if (op === 'recap') {
      if (draft()) return { error: 'draft' }
      const b = one(find('[role="tab"]').filter((el) => /^(まとめ|要約|Recap)$/i.test(label(el))))
      return safeClick(b) ? { ok: true } : { error: 'noRecap' }
    }
    const bodies = find(s.body, pane).filter(
      (el) =>
        !find(s.body, el).length &&
        !el.closest('[contenteditable=true],[data-tid="quoted-message"],[data-tid="quotedReply"]'),
    )
    const byId = new Map()
    const messages = []
    const hash = (v) => {
      let h = 2166136261
      for (let x of v) h = Math.imul(h ^ x.charCodeAt(0), 16777619)
      return 'unstable-' + (h >>> 0).toString(16)
    }
    let lastAuthor = '',
      lastThread = ''
    let partial = false
    for (const el of bodies.slice(-120)) {
      const row = el.closest(s.row) || el.parentElement
      if (!row) continue
      const eid = attr(el, 'id')
      const mid =
        attr(row, 'data-message-id') ||
        attr(el, 'data-message-id') ||
        attr(el.closest('[data-message-id]'), 'data-message-id') ||
        (/^message-body-.+/.test(eid) ? eid.slice(13) : '') ||
        (/^(message|chat-message)-[\d\w:-]{6,}/.test(row.id) ? row.id : '')
      const post = row.closest(s.thread)
      const thread = attr(post, 'data-thread-id') || attr(post, 'data-message-id') || keyOf(post)
      const owner = first(s.author, row)
      const self = row.matches(s.own) || !!first(s.own, row)
      const sender = (
        attr(row, 'data-author-name') ||
        textOf(owner) ||
        label(owner) ||
        attr(row, 'data-sender-name') ||
        ''
      )
        .split('\n')[0]
        .trim()
      const author = sender || (self ? input.user || '自分' : lastThread === thread ? lastAuthor : '')
      const mine = self || !!(author && names.includes(canon(author)))
      lastAuthor = author
      lastThread = thread
      const t = first(s.time, row)
      const time = (attr(t, 'datetime') || attr(t, 'title') || label(t)).slice(0, 90)
      const raw = textOf(el)
      if (!raw) {
        partial = true
        continue
      }
      if (raw.length > 12000) partial = true
      const content = raw.slice(0, 12000)
      const stable = !!mid && mid.length < 300
      const id = stable ? mid : hash([author, time, content].join('|'))
      if (byId.has(id)) {
        partial = true
        continue
      }
      byId.set(id, row)
      messages.push({ id, author: author.slice(0, 120), mine, time, text: content, stable, thread })
    }
    if (!messages.length) return counts ? { counts } : { error: 'noMessages' }
    let scroller = pane
    while (scroller && scroller !== document.body) {
      if (
        /auto|scroll|overlay/.test(getComputedStyle(scroller).overflowY) &&
        scroller.scrollHeight > scroller.clientHeight + 4
      )
        break
      scroller = scroller.parentElement
    }
    if (scroller === document.body) scroller = null
    const end = !scroller || scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 12
    const start = !scroller || scroller.scrollTop <= 12
    const page = { identity, messages, start, end, partial: partial || bodies.length > 120 }
    if (counts) {
      counts.messages = messages.length
      counts.authors = messages.filter((m) => m.author).length
      counts.timestamps = messages.filter((m) => m.time).length
      counts.stable = messages.filter((m) => m.stable).length
      counts.partial = Number(page.partial)
      counts.end = Number(end)
      return { counts }
    }
    if (op === 'observe') return { signals, page }
    if (op === 'read') return { page }
    if (!match) return { error: 'wrongChat' }
    if (op === 'bottom' || op === 'older') {
      if (scroller)
        scroller.scrollTop =
          op === 'bottom'
            ? scroller.scrollHeight
            : Math.max(0, scroller.scrollTop - scroller.clientHeight * 0.72)
      return { ok: true }
    }
    const row = byId.get(target)
    if (op === 'locate') {
      if (!row) return { error: 'missing' }
      row.scrollIntoView({ block: 'center' })
      row.animate([{ backgroundColor: '#c9c9ff' }, { backgroundColor: 'transparent' }], { duration: 2200 })
      return { ok: true }
    }
    if (!row || !messages.find((m) => m.id === target)?.stable) return { error: 'missing' }
    const likeButton = () => one(find(s.like, row))
    if (op === 'likeState') {
      const like = likeButton()
      return {
        liked: !!like && (attr(like, 'aria-pressed') === 'true' || attr(like, 'data-is-selected') === 'true'),
      }
    }
    const actual = messages.map((m) => [m.id, m.author, m.mine, m.time, m.text, m.thread])
    if (!expected.key || !end || page.partial || JSON.stringify(actual) !== JSON.stringify(guard))
      return { error: 'changed' }
    if (op === 'like') {
      const like = likeButton()
      if (!like || attr(like, 'aria-pressed') !== 'false') return { error: 'likeUnavailable' }
      return safeClick(like) ? { ok: true } : { error: 'likeUnavailable' }
    }
    if (op === 'hover') {
      row.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      row.dispatchEvent(new MouseEvent('mouseenter'))
      return { ok: true }
    }
    const root = identity.channel
      ? row.closest(s.thread)
      : pane.closest('main,[role="main"],[data-tid="chat-pane"]') || document
    if (!root || (identity.channel && !messages.find((m) => m.id === target).thread))
      return { error: 'noThread' }
    if (op === 'replyEditor' && identity.channel) {
      if (one(find(s.editor, root))) return { ok: true }
      return safeClick(button(root, /^(返信|返信する|Reply|Reply in thread)$/i))
        ? { ok: true }
        : { error: 'noThread' }
    }
    const ed = one(find(s.editor, root))
    if (!ed || !ed.isContentEditable || ed.closest('[role="dialog"]')) return { error: 'noEditor' }
    if (ed.closest(s.body) || ed.closest('[data-tid*="edit-message"]')) return { error: 'noEditor' }
    let area = ed.closest(s.composer)
    // Some layouts wrap the command bar in an unnamed container. Do not
    // broaden to the whole page or a region containing another message.
    if (!area) {
      let node = ed.parentElement
      while (node && node !== root && node !== document.body && !first(s.body, node)) {
        if (one(find(s.send, node))) {
          area = node
          break
        }
        node = node.parentElement
      }
    }
    if (!area || !root.contains(area) || first(s.body, area) || find(s.editor, area).length !== 1)
      return { error: 'noEditor' }
    if (first(s.extra, area) || ed.querySelector('img,video,a,[contenteditable="false"]'))
      return { error: 'draft' }
    if (find(s.extra, root).some((el) => !el.closest(s.row) && !el.closest(s.side) && !el.closest(s.body)))
      return { error: 'draft' }
    if (op === 'compose') {
      if (textOf(ed) || !tidy(text)) return { error: 'draft' }
      ed.focus()
      if (document.activeElement !== ed || textOf(ed)) return { error: 'draft' }
      if (!document.execCommand('insertText', false, text)) return { error: 'input' }
      return { ok: true }
    }
    if (op === 'send') {
      if (!tidy(text) || textOf(ed) !== tidy(text)) return { error: 'input' }
      const send = one(find(s.send, area))
      return safeClick(send) ? { ok: true } : { error: 'sendButton' }
    }
    return { error: 'unsupported' }
  }
}
