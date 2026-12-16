import type { Agent, Message, Space } from "../../src/shared/types.js"
import { chipText } from "./progress.js"
import { useOverviewChips } from "./useOverviewChips.js"
import "./progress.css"

interface ProgressStripProps {
  spaces: readonly Space[]
  agents: readonly Agent[]
  messages: readonly Message[]
  deskId: string | null
  // Opens that space's Progress tab.
  onOpen: (spaceId: string) => void
}

// Lead's overview, above the chat: a chip for each space with a running job that has a step list. None: nothing shown.
// Phones show ProgressRing instead.
export function ProgressStrip({ spaces, agents, messages, deskId, onOpen }: ProgressStripProps) {
  const chips = useOverviewChips(spaces, agents, messages, deskId)
  if (chips.length === 0) return null
  return (
    <div className="pg-strip" role="group" aria-label="Progress">
      <span className="pg-strip-lbl">Progress</span>
      {chips.map((chip) => (
        <button key={chip.spaceId} type="button" className="pg-chip" title="Opens that space's Progress tab" onClick={() => onOpen(chip.spaceId)}>
          <span>{chip.name}</span>
          <span className="p">{chipText(chip.progress)}</span>
        </button>
      ))}
    </div>
  )
}
