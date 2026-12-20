import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import type { SettingsView } from "../../src/shared/got6Settings.js"
import { LEAD_MODE_BUTTONS, leadModeLabel, leadModeNow, type LeadModeChoice } from "./leadModeChoice.js"
import { fetchSettings, saveSetting } from "./settingsApi.js"
import { onSettingsView } from "./settingsFeed.js"

// The lead's own mode (Settings, Lead): the same setting everywhere; the running lead takes it from its next turn.
function useLeadMode() {
  const [view, setView] = useState<SettingsView | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const stop = onSettingsView(setView)
    void fetchSettings()
    return stop
  }, [])
  const now = leadModeNow(view)
  const pick = async (mode: LeadModeChoice): Promise<boolean> => {
    if (now === null || busy || mode === now.mode) return true
    setBusy(true)
    setFailed(false)
    const result = await saveSetting("leadPermissionMode", mode)
    setBusy(false)
    if (!result.ok) setFailed(true)
    return result.ok
  }
  return { now, busy, failed, pick }
}

function NotSwitched() {
  return (
    <span className="inline-error small" role="alert">
      Not switched.
    </span>
  )
}

// Desktop: Ask / Auto for the lead, in the composer's bottom row beside attach and "Where we stand?".
export function LeadModeSwitch() {
  const { now, busy, failed, pick } = useLeadMode()
  if (now === null) return null
  return (
    <span className="lead-mode" role="group" aria-label="Lead permission mode">
      {LEAD_MODE_BUTTONS.map((button) => (
        <button key={button.mode} type="button" className="lead-mode-btn small" aria-pressed={now.mode === button.mode} title={now.locked ?? button.title} disabled={now.locked !== null || busy} onClick={() => void pick(button.mode)}>
          {button.label}
        </button>
      ))}
      {failed && <NotSwitched />}
    </span>
  )
}

// Phones: a small label in the top bar (slot); a tap opens the two choices. Nothing else on the page moves.
export function LeadModeLabel({ slot }: { slot: HTMLElement | null }) {
  const { now, busy, failed, pick } = useLeadMode()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false)
    }
    document.addEventListener("pointerdown", onPointer)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("pointerdown", onPointer)
      document.removeEventListener("keydown", onKey)
    }
  }, [open])
  if (now === null || slot === null) return null
  const label = leadModeLabel(now.mode)
  return createPortal(
    <span className="lead-mode-label" ref={box}>
      <button type="button" className="lead-mode-chip" aria-haspopup="menu" aria-expanded={open} aria-label={`Lead mode: ${label}`} title={now.locked ?? undefined} disabled={now.locked !== null} onClick={() => setOpen(!open)}>
        {label}
      </button>
      {open && (
        <span className="lead-mode-menu" role="menu" aria-label="Lead permission mode">
          {LEAD_MODE_BUTTONS.map((button) => (
            <button
              key={button.mode}
              type="button"
              role="menuitemradio"
              aria-checked={now.mode === button.mode}
              disabled={busy}
              onClick={() => void pick(button.mode).then((ok) => ok && setOpen(false))}
            >
              <span className="lead-mode-name">{button.label}</span>
              <span className="lead-mode-what">{button.title}</span>
            </button>
          ))}
          {failed && <NotSwitched />}
        </span>
      )}
    </span>,
    slot,
  )
}
