import { useEffect, useRef, useState } from "react"
import type { AccountUsage } from "../../src/shared/types.js"
import { type Ring, type RingGroup, ringDash, topBarRings } from "./usageRings.js"

const RING_RADIUS = 7
const MINUTE_MS = 60_000

// The labels are clock times and minute countdowns, so the clock ticks once a minute, on the minute.
function useMinuteClock(): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    let timer = 0
    const tick = () => {
      setNow(Date.now())
      timer = window.setTimeout(tick, MINUTE_MS - (Date.now() % MINUTE_MS))
    }
    timer = window.setTimeout(tick, MINUTE_MS - (Date.now() % MINUTE_MS))
    return () => window.clearTimeout(timer)
  }, [])
  return now
}

function ResetIcon() {
  return (
    <svg className="usage-reset-icon" width="12" height="12" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v4h4" />
    </svg>
  )
}

function UsageRing({ ring }: { ring: Ring }) {
  const { dash, gap } = ringDash(ring.fill, RING_RADIUS)
  const { label } = ring
  return (
    <span className={`topbar-usage-window usage-${ring.level}`} title={ring.title}>
      <span className="usage-ring" role="meter" aria-label={ring.meterLabel} aria-valuemin={0} aria-valuemax={100} aria-valuenow={ring.percent} aria-valuetext={ring.valueText}>
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <circle className="usage-ring-track" cx="9" cy="9" r={RING_RADIUS} />
          <circle className="usage-ring-fill" cx="9" cy="9" r={RING_RADIUS} strokeDasharray={`${dash} ${gap}`} transform="rotate(-90 9 9)" />
        </svg>
      </span>
      {/* The meter already speaks the reset time. */}
      {label !== null && (
        <span className="usage-ring-label" aria-hidden="true">
          {label.icon && <ResetIcon />}
          <span className={label.icon ? "usage-ring-word usage-ring-word-wide" : "usage-ring-word"}>{label.word} </span>
          {label.time}
        </span>
      )}
    </span>
  )
}

function AccountGroup({ entry }: { entry: RingGroup }) {
  const { group, name, rings } = entry
  const { usage, problem } = group
  return (
    <span className={`small topbar-usage-text${usage?.stale ? " usage-stale" : ""}`} title={group.label}>
      {name !== null && (
        <span className="topbar-usage-name" aria-hidden="true">
          {name}
        </span>
      )}
      {rings.map((ring) => (
        <UsageRing key={ring.key} ring={ring} />
      ))}
      {problem !== null && usage === null && <span className="muted">{problem}</span>}
      {usage?.stale && <span className="visually-hidden">Last report {usage.stale}</span>}
    </span>
  )
}

// Page titles run under the top bar's right zone: they keep this much more room (phoneLayout.css).
const ROOM = "--usage-room"

// One group per account in the top bar, on wide windows only: muted when old, hidden when unknown. A press opens Usage.
export function TopBarUsage({ accounts, onOpen }: { accounts: readonly AccountUsage[]; onOpen: () => void }) {
  const now = useMinuteClock()
  const box = useRef<HTMLDivElement>(null)
  const { compact, groups } = topBarRings(accounts, now)
  const shown = groups.length > 0
  useEffect(() => {
    const element = box.current
    if (element === null) return
    const root = document.documentElement
    const observer = new ResizeObserver(() => root.style.setProperty(ROOM, `${Math.ceil(element.offsetWidth)}px`))
    observer.observe(element)
    return () => {
      observer.disconnect()
      root.style.removeProperty(ROOM)
    }
  }, [shown])
  if (!shown) return null
  return (
    // The press lands here from the rings (which keep their hover text) and from the button (keyboard, screen readers).
    <div className="topbar-usage" ref={box} onClick={onOpen}>
      <span className={`topbar-usage-accounts${compact ? " topbar-usage-compact" : ""}`}>
        {groups.map((entry) => (
          <AccountGroup key={entry.group.key} entry={entry} />
        ))}
      </span>
      <button type="button" className="reset topbar-usage-open" aria-label="Open Usage" />
    </div>
  )
}
