import type { CSSProperties } from "react"
import { createPortal } from "react-dom"
import type { Agent, Message, Space } from "../../src/shared/types.js"
import { overviewRing, type OverviewRing } from "./progress.js"
import { useOverviewChips } from "./useOverviewChips.js"

interface ProgressRingProps {
  spaces: readonly Space[]
  agents: readonly Agent[]
  messages: readonly Message[]
  deskId: string | null
  // The place in the top bar; null until it is mounted.
  slot: HTMLElement | null
  // Opens that space's Progress tab.
  onOpen: (spaceId: string) => void
  onOpenSpaces: () => void
}

// Phones: the Lead strip as one ring in the top bar, beside the search (phoneLayout.css). None running: nothing shown.
export function ProgressRing({ spaces, agents, messages, deskId, slot, onOpen, onOpenSpaces }: ProgressRingProps) {
  const ring = overviewRing(useOverviewChips(spaces, agents, messages, deskId))
  if (ring === null || slot === null) return null
  return createPortal(<RingButton ring={ring} onOpen={onOpen} onOpenSpaces={onOpenSpaces} />, slot)
}

export function RingButton({ ring, onOpen, onOpenSpaces }: { ring: OverviewRing } & Pick<ProgressRingProps, "onOpen" | "onOpenSpaces">) {
  const { spaceId } = ring
  return (
    <button type="button" className={`progress-ring${ring.text.length <= 2 && !ring.text.endsWith("%") ? " short" : ""}`} aria-label={ring.label} style={{ "--p": ring.fill } as CSSProperties} onClick={() => (spaceId === null ? onOpenSpaces() : onOpen(spaceId))}>
      <span aria-hidden="true">{ring.text}</span>
    </button>
  )
}
