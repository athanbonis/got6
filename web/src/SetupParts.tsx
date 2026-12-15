import { useState, type ReactNode } from "react"
import { copyText } from "./clipboard.js"

// Small pieces the Setup sections share.

const ICONS = {
  check: "M3.5 8.5l3 3 6-7",
  warn: "M8 2.5l6 11H2zM8 6.5v3.5M8 12h.01",
  cross: "M4.5 4.5l7 7M11.5 4.5l-7 7",
  chevron: "M6 3.5L10.5 8 6 12.5",
  history: "M8 2.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM8 5v3l2 1.5",
} as const

export function SetupIcon({ name, className }: { name: keyof typeof ICONS; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  )
}

export function Spinner() {
  return <span className="setup-spinner" aria-hidden="true" />
}

export function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState<boolean | null>(null)
  return (
    <span className="setup-command">
      <code>{command}</code>
      <button type="button" className="btn small" onClick={() => void copyText(command).then(setCopied)}>
        {copied === true ? "Copied" : copied === false ? "Copy failed" : "Copy"}
      </button>
    </span>
  )
}

// A section folded to one line. Its content stays mounted, so typed text survives folding.
export function Fold({ title, summary, open, onOpen, children }: { title: string; summary: string; open: boolean; onOpen: (open: boolean) => void; children: ReactNode }) {
  return (
    <section className="setup-sec">
      <details className="setup-fold" open={open} onToggle={(event) => event.target === event.currentTarget && onOpen(event.currentTarget.open)}>
        <summary>
          <b>{title}</b>
          <span className="muted small setup-sum">{summary}</span>
          <SetupIcon name="chevron" className="setup-chev" />
        </summary>
        <div className="setup-fold-body">{children}</div>
      </details>
    </section>
  )
}

// A label on the left, its control on the right.
export function Option({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="setup-option">
      {htmlFor === undefined ? <span className="setup-key">{label}</span> : <label className="setup-key" htmlFor={htmlFor}>{label}</label>}
      <div className="setup-control">{children}</div>
    </div>
  )
}

export interface Choice {
  id: string
  name: string
  pressed: boolean
}

// locked: company policy set it. busy: another save runs, so a press waits; it keeps focus.
export function Choices({ label, choices, locked, busy, onPick, children }: { label: string; choices: readonly Choice[]; locked: boolean; busy: boolean; onPick: (id: string) => void; children?: ReactNode }) {
  return (
    <div className="setup-choices" role="group" aria-label={label}>
      {choices.map((choice) => (
        <button key={choice.id} type="button" className="setup-choice" aria-pressed={choice.pressed} disabled={locked} aria-disabled={busy || undefined} onClick={() => !busy && onPick(choice.id)}>
          {choice.name}
        </button>
      ))}
      {children}
    </div>
  )
}

export function Switch({ label, on, locked, busy, onClick }: { label: string; on: boolean; locked: boolean; busy: boolean; onClick: () => void }) {
  return <button type="button" className="sw" role="switch" aria-checked={on} aria-label={label} disabled={locked} aria-disabled={busy || undefined} onClick={() => !busy && onClick()} />
}
