import { createRoot } from 'react-dom/client'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { CheckCircle2, AlertCircle, LoaderCircle } from 'lucide-react'
import {
  AppContext,
  type State,
  request,
  type Request,
  type Ticket,
  type SyncInfo,
  type ImportInfo,
  type View,
  type Dialog,
  type Controller,
  type Workspace,
  now,
  jst,
  views,
} from './domain'
import { Desk } from './Desk'
import { ReadTest } from './ReadTest'
import { Shell, TeamsPanel } from './Shell'
import { Dialogs } from './Dialogs'
import { Button } from './ui'
import './style.css'
import './app.css'
import './today.css'
import './Desk.css'

function textOf(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}
function targetTab(view: View, id: string | undefined, w: Workspace): number {
  if (!id) return 0
  if (view === 'tasks') return w.tasks.find((t) => t.id === id)?.done ? 2 : 0
  if (view === 'notes') return 0
  const item = w.items.find((i) => i.id === id)
  return item?.status === 'held' ? 2 : item && ['done', 'ignored'].includes(item.status) ? 3 : 0
}
function App() {
  const [state, setState] = useState<State | null>(null)
  const [loading, setLoading] = useState(false)
  const [modal, setModal] = useState<Dialog | null>(null)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const undo = useRef<(() => void) | undefined>(undefined)
  const [route, setRoute] = useState<{ view: View; id?: string; tab: number; key: number }>({
    view: 'inbox',
    tab: 0,
    key: 0,
  })
  const [ts, setTs] = useState(now)
  const timer = useRef<number | undefined>(undefined)
  const latest = useRef<State | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const busy = useRef(false)
  const notify = useCallback((s: string, action?: () => void) => {
    undo.current = action
    setToast(s)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setToast(''), action ? 9000 : 4300)
  }, [])
  const open = useCallback((d: Dialog | null) => {
    setError('')
    setToast('')
    setModal(d)
  }, [])
  const go = useCallback(
    (view: View, id?: string, tab?: number) => {
      open(null)
      setRoute((r) => ({ view, id, tab: tab ?? targetTab(view, id, latest.current!.w), key: r.key + 1 }))
    },
    [open],
  )
  const shortcut = useEffectEvent((target: string) => {
    // Raising the window should never discard an in-progress approval or a form.
    if (!state || modal || state.manual || state.check || busy.current) return
    if (target === 'today') go('today')
    if (target === 'review') open({ kind: 'notice', recent: true })
    if (target === 'task') open({ kind: 'task' })
  })
  useEffect(() => {
    if (!isTauri()) return
    const stop = getCurrentWebview()
      .listen<string>('assist-open', (event) => shortcut(event.payload))
      .catch(() => undefined)
    return () => {
      void stop.then((fn) => fn?.())
    }
  }, [])
  const refresh = useCallback(async () => {
    const s = await request<State | { unchanged: true; busy: boolean }>({
      op: 'state',
      since: latest.current?.epoch,
    })
    if ('unchanged' in s) {
      setState((old) => (old && old.busy !== s.busy ? { ...old, busy: s.busy } : old))
      return
    }
    if (latest.current && latest.current.epoch > s.epoch) return
    if (
      !latest.current &&
      s.w.config.start_today &&
      (s.w.sources.length || s.w.items.length || s.w.notes.length || s.w.tasks.length)
    )
      setRoute({ view: 'today', tab: 0, key: 0 })
    latest.current = s
    setState(s)
    document.documentElement.dataset.assistReady = 'yes'
  }, [])
  useEffect(() => {
    const poll = () => refresh().catch((err) => setError(textOf(err)))
    poll()
    const id = window.setInterval(() => {
      setTs(now())
      if (!busy.current) poll()
    }, 2500)
    return () => window.clearInterval(id)
  }, [refresh])
  useEffect(() => {
    const keyboard = (e: KeyboardEvent) => {
      if (
        !latest.current ||
        latest.current.manual ||
        latest.current.check ||
        modal ||
        e.isComposing ||
        e.altKey ||
        e.shiftKey ||
        !(e.ctrlKey || e.metaKey)
      )
        return
      const key = e.key.toLowerCase()
      const editing =
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || e.target.matches('input,textarea,select'))
      if (key === 'k') {
        e.preventDefault()
        open({ kind: 'search' })
      } else if (!editing && key === 'n') {
        e.preventDefault()
        open({ kind: 'task' })
      } else if (!editing && /^[1-5]$/.test(key)) {
        e.preventDefault()
        go(views[Number(key) - 1])
      }
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  }, [modal, open, go])
  async function run<T = null>(req: Request, success?: string): Promise<T | undefined> {
    if (busy.current) return undefined
    setError('')
    setLoading(true)
    busy.current = true
    try {
      const result = await request<T>({ ...req, demo: state?.demo })
      await refresh()
      if (success) notify(success)
      return result
    } catch (err) {
      setError(textOf(err))
      await refresh().catch(() => undefined)
      return undefined
    } finally {
      setLoading(false)
      busy.current = false
    }
  }
  if (!state)
    return (
      <div className="startup">
        <img src="/logo.svg" width="56" height="56" alt="" />
        <h1>Teams Assist</h1>
        {error ? (
          <>
            <p>{error}</p>
            <Button onClick={() => location.reload()}>再読み込み</Button>
          </>
        ) : (
          <LoaderCircle size={24} className="spin" />
        )}
      </div>
    )
  const { w } = state
  const groups = [...new Set([...w.sources, ...w.tasks].map((s) => s.group).filter(Boolean))]
  async function sync(source?: string, recap = false) {
    const info = await run<SyncInfo>({ op: 'sync', id: source, recap })
    if (info)
      notify(
        state?.demo
          ? 'サンプルの確認を完了しました。通信はありません。'
          : '新規・更新 ' +
              info.count +
              ' 件　議事録 ' +
              info.notes +
              ' 件' +
              (info.failed ? '　要確認 ' + info.failed + ' 件' : ''),
      )
  }
  async function teams(source?: string, message?: string) {
    if (state?.demo) {
      if (source) open({ kind: 'messages', source, message })
      else open({ kind: 'demo' })
      return
    }
    const result = await run<{ warning?: string } | null>({ op: 'teams', visible: true, id: source, message })
    if (result !== undefined) {
      open(null)
      if (result?.warning) notify(result.warning)
    }
  }
  async function prepare(req: { id: string; mode: Ticket['mode']; text?: string; source?: string }) {
    const ticket = await run<Ticket>({ op: 'prepare', ...req })
    if (ticket) open({ kind: 'approve', ticket })
  }
  async function importFile(data?: File) {
    if ((state?.lab || state?.demo) && !data) {
      file.current?.click()
      return
    }
    let req: Request = { op: 'begin_import' }
    if (data) {
      if (data.size > 4 * 1024 * 1024) {
        setError('サンプルでの取り込みは 4 MB までです。')
        return
      }
      const bytes = Array.from(new Uint8Array(await data.arrayBuffer()))
      req = { ...req, filename: data.name, bytes }
    }
    const info = await run<ImportInfo | null>(req)
    if (info) open({ kind: 'import', info })
  }
  const value: Controller = {
    state,
    working: loading || state.busy,
    groups,
    modal,
    current: state.demo ? state.demo_time.slice(0, 16) : jst(ts),
    today: state.demo ? state.demo_time.slice(0, 10) : jst(ts).slice(0, 10),
    notify,
    open,
    go,
    run,
    teams,
    sync,
    prepare,
    importFile: () => {
      void importFile()
    },
  }
  return (
    <AppContext.Provider value={value}>
      <input
        hidden
        type="file"
        ref={file}
        aria-label="文字起こしファイル"
        accept=".vtt,.docx,.txt"
        onChange={(e) => {
          const data = e.target.files?.[0]
          e.target.value = ''
          if (data) void importFile(data)
        }}
      />
      {state.docked ? (
        <Desk key={String(state.demo)} route={route} />
      ) : (
        <div hidden={state.manual}>
          {state.check ? <ReadTest /> : <Shell key={String(state.demo)} route={route} />}
        </div>
      )}
      {state.manual && <TeamsPanel />}
      {modal && <Dialogs key={modal.kind} error={error} busy={loading} toast={toast} />}
      {!modal && loading && <div className="loadingline" />}
      {!modal && error ? (
        <button
          className={'error-toast c ' + (state.manual ? 'in-bar' : '')}
          role="alert"
          onClick={() => setError('')}
        >
          <AlertCircle size={19} />
          {error}
          <span>×</span>
        </button>
      ) : !modal && toast ? (
        <div id="toast" role="status" className={state.manual ? 'in-bar' : ''}>
          <CheckCircle2 size={18} />
          {toast}
          {undo.current && (
            <button
              type="button"
              disabled={loading}
              onClick={() => {
                const action = undo.current
                undo.current = undefined
                setToast('')
                action?.()
              }}
            >
              元に戻す
            </button>
          )}
        </div>
      ) : null}
    </AppContext.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
