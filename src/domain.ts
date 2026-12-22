import { invoke, isTauri } from '@tauri-apps/api/core'
import { createContext, useContext } from 'react'

export interface Config {
  user: string
  aliases: string[]
  organization: string
  interval_minutes: number
  chat_days: number
  summary_days: number
  audit_days: number
  automatic: boolean
  use_ai: boolean
  endpoint: string
  model: string
  auth: 'bearer' | 'api-key' | 'none'
  output_dir: string
  watch_dir: string
  save_transcript: boolean
  auto_recap: boolean
  allow_posting: boolean
  max_scrolls: number
  start_at_login: boolean
  start_today: boolean
}
export interface Identity {
  account: string
  tenant: string
  key: string
  title: string
  channel: boolean
}
export interface Message {
  id: string
  author: string
  mine: boolean
  time: string
  text: string
  seen: number
  changed: number
  review: string
  stable: boolean
  thread: string
}
export interface Source {
  changes: string[]
  id: string
  identity: Identity
  group: string
  enabled: boolean
  meeting: boolean
  last_attempt: number
  last_success: number
  range_start: string
  range_end: string
  anchor: string
  latest: string
  coverage: string
  reason: string
  count: number
  occurrences: string[]
  last_recap: string
  recap_status: string
  messages: Message[]
}
export interface Suggestion {
  title: string
  due: string
  owner: string
  evidence: string
}
export interface Item {
  id: string
  source: string
  message: string
  fingerprint: string
  author: string
  kind: 'reply' | 'promise' | 'waiting' | 'check'
  title: string
  summary: string
  draft: string
  tag: string
  urgent: boolean
  status: 'open' | 'done' | 'ignored' | 'held' | 'unknown' | 'sending'
  suggestions: Suggestion[]
  created: number
  updated: number
  snooze_until: number
  via: string
  stale: boolean
  draft_edited: boolean
  like_suggested: boolean
  response: string
  follow_up: string
}
export interface Task {
  id: string
  title: string
  due: string
  requester: string
  group: string
  memo: string
  origins: string[]
  accepted: [string, string][]
  steps: { title: string; done: boolean }[]
  done: boolean
  created: number
  updated: number
  changes: string[]
}
export interface Cue {
  time: string
  speaker: string
  text: string
}
export interface Point {
  text: string
  evidence: string
}
export interface Note {
  id: string
  title: string
  started: string
  source: string
  summary: string
  decisions: Point[]
  open: Point[]
  actions: Suggestion[]
  cues: Cue[]
  via: string
  markdown: string
  path: string
  created: number
  revision: number
  content_id: string
  edited: boolean
  full_transcript: boolean
}
export interface Delivery {
  pending_text: string
  id: string
  item: string
  source: string
  mode: string
  state: string
  ts: number
  reason: string
}
export interface Workspace {
  config: Config
  sources: Source[]
  items: Item[]
  tasks: Task[]
  notes: Note[]
  audit: { ts: number; action: string; result: string; reference: string }[]
  deliveries: Delivery[]
  last_sync: number
  revision: number
  paused: boolean
  last_error: string
}
export interface Candidate {
  hidden: boolean
  key: string
  origin: string
  meeting: boolean
  requester: string
  group: string
  suggestion: Suggestion
  duplicate: string | null
}
export interface TaskPrefill {
  origin: string
  raw: { id: string; message: string; signature: string; review: string }
  suggestion: Suggestion
}
export interface ReviewPosition {
  snapshot: Set<string>
  category: string
  limit: number
}
export type TaskBack =
  | { kind: 'messages'; source: string; message?: string; query?: string; scroll?: number }
  | {
      kind: 'notice'
      recent?: boolean
      chat?: string
      group?: string
      resume?: ReviewPosition
      scroll?: number
    }
export interface State {
  candidates: Candidate[]
  check: boolean
  w: Workspace
  demo: boolean
  lab: boolean
  docked: boolean
  monitor: null | {
    at: number
    rows?: number
    unread?: number
    mentioned?: number
    source?: string
    reason?: string
    error?: string
  }
  manual: boolean
  busy: boolean
  epoch: number
  has_key: boolean
  config_dir: string
  demo_time: string
  review_count: number
}
export interface Ticket {
  nonce: string
  expires: number
  identity: Identity
  mode: 'like' | 'reply' | 'share'
  text: string
  target: Message
  recent: Message[]
  source: string
  id: string
}
export interface Inspection {
  identity: Identity
  verified: boolean
  id: string | null
  partial: boolean
  count: number
}
export interface ImportInfo {
  title: string
  started: string
  filename: string
  count: number
  preview: Cue[]
}
export interface SyncInfo {
  count: number
  notes: number
  failed: number
}
export type View = 'today' | 'inbox' | 'tasks' | 'waiting' | 'notes'
export type Dialog =
  | { kind: 'settings'; tab?: number }
  | { kind: 'sources'; id?: string }
  | TaskBack
  | { kind: 'inspect'; info: Inspection }
  | { kind: 'diagnose'; counts: Record<string, number> }
  | { kind: 'history' | 'search' | 'demo' | 'menu' | 'help' }
  | { kind: 'candidates'; group?: string }
  | {
      kind: 'task'
      task?: Task
      origin?: string
      suggestion?: Suggestion
      raw?: TaskPrefill['raw']
      original?: Message
      back?: TaskBack
      day?: string
      group?: string
    }
  | { kind: 'snooze'; item: Item }
  | { kind: 'share' | 'editNote'; note: Note }
  | { kind: 'approve'; ticket: Ticket }
  | { kind: 'import'; info: ImportInfo }
  | { kind: 'confirm'; title: string; body: string; action: string; run: () => Promise<void> }

export type Request = { op: string; [key: string]: unknown }
export async function request<T>(request: Request): Promise<T> {
  if (isTauri()) return invoke<T>('assist', { request })
  if (import.meta.env.DEV) {
    const key = document.querySelector<HTMLMetaElement>('meta[name="assist-lab"]')?.content
    if (key) {
      const res = await fetch('/__lab', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Assist-Lab': key },
        body: JSON.stringify(request),
      })
      const data = await res.json()
      if (data.error) throw new Error(data.error)
      return data.result
    }
  }
  throw new Error('Windows アプリから開いてください。開発用の試験画面は npm run lab で起動できます。')
}
export interface Controller {
  state: State
  working: boolean
  modal: Dialog | null
  groups: string[]
  today: string
  current: string
  go: (v: View, id?: string, tab?: number) => void
  open: (d: Dialog | null) => void
  notify: (s: string, undo?: () => void) => void
  run: <T = null>(req: Request, success?: string) => Promise<T | undefined>
  sync: (source?: string, recap?: boolean) => Promise<void>
  teams: (source?: string, message?: string) => Promise<void>
  prepare: (req: { id: string; mode: Ticket['mode']; text?: string; source?: string }) => Promise<void>
  importFile: () => void
}
export const AppContext = createContext<Controller | null>(null)
export function useApp() {
  return useContext(AppContext)!
}
export function jst(ts: number) {
  return new Date(ts * 1000 + 9 * 3600000).toISOString().slice(0, 16)
}
export const now = () => Math.floor(Date.now() / 1000)
export function dateTime(t: string, full = false) {
  if (!t) return '日時未確認'
  if (!/^\d{4}-\d\d-\d\d/.test(t)) return t
  const date = /Z$|[+-]\d\d:\d\d$/.test(t) && Number.isFinite(Date.parse(t)) ? jst(Date.parse(t) / 1000) : t
  return date
    .slice(full ? 0 : 5, 16)
    .replace('T', ' ')
    .replaceAll('-', '/')
}
export function stamp(ts: number) {
  return ts ? dateTime(jst(ts)) : '未確認'
}
export const due = (s: string) => (s ? dateTime(s) : '期限なし')
export function clock(time: string, today: string) {
  const full = dateTime(time, true)
  return full.startsWith(today.replaceAll('-', '/')) ? full.slice(11) : dateTime(time)
}
export const norm = (s: string) => s.normalize('NFKC').replace(/\s/g, '').toLowerCase()
export function mine(cfg: Config, owner: string) {
  return !!owner && [cfg.user, ...cfg.aliases].some((n) => norm(n) === norm(owner))
}
export function sourceOf(w: Workspace, source: string) {
  return w.sources.find((s) => s.id === source)
}
export function messageOf(w: Workspace, item: Item) {
  if (item.stale) return undefined
  return sourceOf(w, item.source)?.messages.find((m) => m.id === item.message)
}
export const liveItem = (i: Item) => ['open', 'unknown', 'sending'].includes(i.status)
export function accepted(t: Task, origin: string, title: string) {
  return (
    t.origins.includes(origin) &&
    (norm(t.title) === norm(title) ||
      t.accepted.some(([id, label]) => id === origin && norm(label) === norm(title)))
  )
}
export function dayChoices(today: string) {
  const base = new Date(today + 'T00:00:00Z')
  const add = (n: number) => new Date(base.getTime() + n * 86400000).toISOString().slice(0, 10)
  return [
    ['今日', today],
    ['明日', add(1)],
    ['来週の月曜', add(7 - ((base.getUTCDay() + 6) % 7))],
    ['期限なし', ''],
  ]
}
export function via(code: string) {
  return (
    (
      { manual: '手動追加', sample: 'サンプル', local: 'ローカル抽出', ai: '社内 AI' } as Record<
        string,
        string
      >
    )[code] ?? code
  )
}
export function sourceIssue(s: Source) {
  return s.enabled && !['ok', 'initial'].includes(s.coverage)
}
export const operation = (mode: string) =>
  mode === 'like' ? 'いいね' : mode === 'share' ? '議事録を共有' : '返信'
export const types: Record<View, string> = {
  today: '今日',
  inbox: '要返信',
  tasks: '自分の TODO',
  waiting: '相手待ち',
  notes: '議事録',
}
export const views = Object.keys(types) as View[]
export const statuses: Record<string, string> = {
  open: '未対応',
  done: '対応済み',
  ignored: '対応不要',
  held: '保留',
  unknown: '送信結果の確認が必要',
  sending: '送信中',
}
export const coverage: Record<string, string> = {
  initial: '初回取得',
  partial: '一部取得',
  gap: '未取得区間あり',
  ok: '確認済み',
  refresh: '再取得が必要',
  error: '取得できません',
}
