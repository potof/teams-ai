import type { ReactNode, CSSProperties, ButtonHTMLAttributes } from 'react'
import { Check, ChevronLeft, X, ArrowRight, AlertCircle } from 'lucide-react'
import { useApp, clock, type Message } from './domain'
import { useRef, useEffect } from 'react'

const portraits = import.meta.glob<string>('./avatars/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
})
const people = [
  '鈴木 遥',
  '佐藤 美咲',
  '田中 健',
  '高橋 葵',
  '中村 翔太',
  '伊藤 絵里',
  '小林 大輔',
  '山本 直子',
]
export function Avatar({ name, size = 37 }: { name: string; size?: number }) {
  const { state } = useApp()
  const index = people.indexOf(name)
  const n = (name.codePointAt(0) || 2) % 6
  const pair = [
    ['#e6ebff', '#595ab5'],
    ['#d9f3ef', '#167268'],
    ['#ffe7cf', '#ab5f33'],
    ['#e1efff', '#396aa4'],
    ['#f9e0ed', '#964574'],
    ['#efebff', '#6b55bc'],
  ][n]
  return (
    <span
      className="av"
      aria-hidden
      style={{
        width: size,
        height: size,
        background: pair[0],
        color: pair[1],
        fontSize: Math.round(size * 0.43),
        fontWeight: 650,
      }}
    >
      {state.demo && index >= 0 ? (
        <img src={portraits['./avatars/' + index + '.svg']} alt="" width={size} height={size} />
      ) : (
        name.trim().slice(0, 1) || '?'
      )}
    </span>
  )
}
export function Dot({ name }: { name: string }) {
  const { groups } = useApp()
  const n = groups.indexOf(name)
  return (
    <span
      className="dot"
      style={
        {
          '--dot': ['#7779da', '#23a895', '#dd9364', '#d6779d', '#5994df', '#71a063'][n % 6] || '#8790a6',
        } as CSSProperties
      }
    />
  )
}
type B = ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }
export function Button({ primary = false, className = '', ...rest }: B) {
  return <button type="button" className={'btn ' + (primary ? 'primary ' : '') + className} {...rest} />
}
export function IconBtn({ title, className = '', ...rest }: B & { title: string }) {
  return <button type="button" aria-label={title} title={title} className={'sq ' + className} {...rest} />
}
export function Tag({ tone = '', children }: { tone?: string; children: ReactNode }) {
  return <span className={'tag ' + tone}>{children}</span>
}
export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="field">
      {label}
      {children}
      {hint && <small className="fieldhint">{hint}</small>}
    </label>
  )
}
export function Toggle({
  label,
  checked,
  set,
  hint,
  disabled,
}: {
  label: string
  checked: boolean
  set: (v: boolean) => void
  hint?: ReactNode
  disabled?: boolean
}) {
  return (
    <label className="toggle c">
      <span className="fill">
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => set(e.target.checked)}
      />
    </label>
  )
}
export function Warn({ children }: { children: ReactNode }) {
  return (
    <div className="warn c">
      <AlertCircle size={17} />
      <span>{children}</span>
    </div>
  )
}
export function Tabs({ choices, tab, set }: { choices: string[]; tab: number; set: (n: number) => void }) {
  return (
    <div className="tabs">
      {choices.map((label, n) => (
        <button
          key={label}
          aria-pressed={tab === n}
          className={tab === n ? 'active' : ''}
          onClick={() => set(n)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}
export function Modal({
  title,
  children,
  close,
  wide = false,
  scroll = 0,
  error = '',
  busy = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
  scroll?: number
  error?: string
  busy?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    d.scrollTop = scroll
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
      aria-labelledby="mtitle"
    >
      <div className="modalhead c between">
        <h2 id="mtitle">{title}</h2>
        <IconBtn title="閉じる" disabled={busy} onClick={close}>
          <X size={19} />
        </IconBtn>
      </div>
      <div id="modalbody">{children}</div>
      {error && (
        <div className="dialogerror" role="alert">
          <Warn>{error}</Warn>
        </div>
      )}
      {busy && <div className="loadingline" />}
    </dialog>
  )
}
export function Mark({ on }: { on: boolean }) {
  return <span className={'circle ' + (on ? 'on' : '')}>{on && <Check size={13} strokeWidth={3} />}</span>
}
export function Msg({ m, focus = false, actions }: { m: Message; focus?: boolean; actions?: ReactNode }) {
  const { today } = useApp()
  return (
    <div className={'msg ' + (focus ? 'last' : '')}>
      <Avatar name={m.author} size={34} />
      <div className="fill">
        <div className="c name">
          <b className={m.mine ? 'mine' : ''}>{m.author || '投稿者不明'}</b>
          {m.mine && <Tag tone="purple">自分</Tag>}
          <time title={m.time}>{clock(m.time, today)}</time>
          {actions && <span className="push">{actions}</span>}
        </div>
        <p className="bodymsg">{m.text}</p>
      </div>
    </div>
  )
}
export function Blank({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="blank">
      {icon}
      {children}
    </div>
  )
}
export function SectionTop({
  title,
  path,
  actions,
  children,
}: {
  title: string
  path: ReactNode
  actions?: ReactNode
  children?: ReactNode
}) {
  return (
    <header className="topdetail">
      <div className="between c">
        <div className="path c fill">
          <button
            aria-label="一覧に戻る"
            className="sq back"
            onClick={() => window.dispatchEvent(new Event('assist-back'))}
          >
            <ChevronLeft size={20} />
          </button>
          {path}
        </div>
        {actions}
      </div>
      <h2>{title}</h2>
      {children}
    </header>
  )
}
export function Related({
  title,
  hint,
  icon,
  click,
}: {
  title: string
  hint: string
  icon: ReactNode
  click: () => void
}) {
  return (
    <button className="source" onClick={click}>
      <span className="blockicon purple">{icon}</span>
      <span className="fill">
        <b>{title}</b>
        <small>{hint}</small>
      </span>
      <ArrowRight size={16} color="#787f98" />
    </button>
  )
}
