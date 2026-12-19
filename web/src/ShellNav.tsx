import { LeadIcon } from "./TabIcons.js"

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

// Off Lead on a desktop window, this one button goes back to it.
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
