import type { ReactNode } from "react"
import { LeadIcon, SpacesIcon } from "./TabIcons.js"
import { SHELL_TABS, tabName, type ShellTab } from "./shellTabs.js"

const ICONS: Record<ShellTab, ReactNode> = {
  spaces: <SpacesIcon className="tab-icon" />,
  lead: <LeadIcon className="tab-icon" />,
}

interface ShellNavProps {
  tab: ShellTab
  // Whether the current tab's folded list is shown; null when the list never folds.
  listOpen: boolean | null
  onTab: (tab: ShellTab) => void
  // Top bar on wide and narrow windows, bottom bar on phones.
  place: "top" | "bottom"
  // A dot on Lead while cards wait; needs: one blocks an agent.
  leadBadge?: { needs: boolean; label: string } | null
}

export function ShellNav({ tab, listOpen, onTab, place, leadBadge }: ShellNavProps) {
  return (
    <nav className={`shell-nav shell-nav-${place}`} aria-label="Views">
      {SHELL_TABS.map((entry) => {
        const current = entry.tab === tab
        const badge = entry.tab === "lead" ? (leadBadge ?? null) : null
        return (
          <button
            key={entry.tab}
            type="button"
            data-section={entry.section ?? undefined}
            className={`shell-tab${current ? " current" : ""}`}
            aria-current={current ? "page" : undefined}
            aria-expanded={current && entry.section !== null && listOpen !== null ? listOpen : undefined}
            aria-label={tabName(entry.label, badge, place)}
            title={place === "bottom" ? entry.label : undefined}
            onClick={() => onTab(entry.tab)}
          >
            {ICONS[entry.tab]}
            {place === "top" && <span className="tab-label">{entry.label}</span>}
            {badge !== null && (
              <span className={`tab-dot${badge.needs ? " needs" : ""}`} aria-hidden="true" />
            )}
          </button>
        )
      })}
    </nav>
  )
}

// Shown on the Spaces tab: hides or shows the spaces list.
export function SpacesToggle({ expanded, onToggle }: { expanded: boolean; onToggle: () => void }) {
  return (
    <button type="button" className="icon-btn spaces-toggle" aria-expanded={expanded} aria-label={expanded ? "Hide the spaces list" : "Show the spaces list"} title={expanded ? "Hide spaces" : "Show spaces"} onClick={onToggle}>
      <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
        <rect x="2.5" y="3.5" width="15" height="13" rx="2" />
        <path d="M7.5 3.5v13" />
      </svg>
    </button>
  )
}

// With the new lead shell on a desktop window the tabs are gone; off Lead, this one button goes back to it.
export function LeadReturn({ onPress }: { onPress: () => void }) {
  return (
    <nav className="shell-nav shell-nav-top" aria-label="Views">
      <button type="button" className="shell-tab" aria-label="Back to Lead" onClick={onPress}>
        <LeadIcon className="tab-icon" />
        <span className="tab-label">Lead</span>
      </button>
    </nav>
  )
}
