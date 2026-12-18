import { ShellCanvas } from "./shell/ShellCanvas.js"
import "./shell/shellSpaces.css"

// Top bar, Lead tab: switch Lead between the chat and the Shell's spaces. The icon is a small still shell.
export function LeadGraphToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <button type="button" className={`btn small graph-btn${open ? " on" : ""}`} aria-pressed={open} aria-label="Spaces" title="Spaces" onClick={onToggle}>
      <ShellCanvas size="tiny" width={30} height={30} state="idle" moving={false} className="graph-shell" />
    </button>
  )
}
