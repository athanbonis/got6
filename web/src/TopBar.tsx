import type { ReactNode } from "react"

interface TopBarProps {
  // Left edge: the Lead page's Spaces button, and room for it to fill.
  start: ReactNode
  // Right zone, after the live slot: the panels button, the usage rings on wide windows, the profile.
  end: ReactNode
  // The fixed place of the progress ring and the Lead's Auto, first in the right zone.
  live: ReactNode
}

export function TopBar({ start, end, live }: TopBarProps) {
  return (
    <header className="topbar">
      <div className="topbar-start">{start}</div>
      <div className="topbar-end">
        {live}
        {end}
      </div>
    </header>
  )
}
