// Top bar, Lead tab: switch Lead between the chat and the full live graph. An icon: dots joined by lines.
export function LeadGraphToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button type="button" className={`btn small graph-btn${open ? " on" : ""}`} aria-pressed={open} aria-label="Live graph" title="Live graph" onClick={onToggle}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="M6 6l12 3M6 6l5 12M18 9l-7 9M18 9l1 9" />
        <circle cx="6" cy="6" r="2.2" fill="currentColor" stroke="none" />
        <circle cx="18" cy="9" r="2.2" fill="currentColor" stroke="none" />
        <circle cx="11" cy="18" r="2.2" fill="currentColor" stroke="none" />
        <circle cx="19" cy="18" r="1.6" fill="currentColor" stroke="none" />
      </svg>
    </button>
  )
}
