import type { ReactNode } from "react"
import type { AccountUsage } from "../../src/shared/types.js"
import { TopBarUsage } from "./TopBarUsage.js"

interface TopBarProps {
  accounts: readonly AccountUsage[]
  // The rings open the Usage page.
  onOpenUsage: () => void
  // Left edge, above the list it opens: the spaces list toggle, when shown. The window title already names the app.
  start: ReactNode
  // The view tabs; null when they sit in the bottom bar.
  nav: ReactNode
  // Right zone, after usage: the profile.
  end: ReactNode
  // Phones: the fixed place of the progress ring and the Lead's Auto, first in the right zone. Null elsewhere.
  live?: ReactNode
}

export function TopBar({ accounts, onOpenUsage, start, nav, end, live = null }: TopBarProps) {
  return (
    <header className="topbar">
      <div className="topbar-start">
        {start}
        {nav}
      </div>
      <div className="topbar-end">
        {live}
        <div className="topbar-usage">
          <TopBarUsage accounts={accounts} />
          <button type="button" className="reset topbar-usage-open" aria-label="Open Usage" title="Usage" onClick={onOpenUsage} />
        </div>
        {end}
      </div>
    </header>
  )
}
