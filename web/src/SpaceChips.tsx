import { useContext } from "react"
import { LeadSpaceChipsContext } from "./leadSpaceChips.js"

// Tiny muted chips at a lead message bubble's bottom-right, one per space it is about; clicking one opens the space.
export function SpaceChips({ messageId }: { messageId: string }) {
  const ctx = useContext(LeadSpaceChipsContext)
  const set = ctx?.sets.get(messageId)
  if (!ctx || !set) return null
  return (
    <span className="space-chips">
      {set.chips.map((chip) => (
        <button key={chip.id} type="button" className="space-chip" title={`Open ${chip.label}`} onClick={() => ctx.open(chip.id)}>
          {chip.emoji !== null && <span aria-hidden="true">{chip.emoji}</span>}
          {chip.label}
        </button>
      ))}
      {set.more > 0 && <span className="space-chip more">+{set.more}</span>}
    </span>
  )
}
