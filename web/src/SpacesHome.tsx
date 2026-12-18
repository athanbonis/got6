import { useMemo, useState } from "react"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { Agent, Message, PendingPermission, Space } from "../../src/shared/types.js"
import { projectLines } from "./leadChat.js"
import { ShellSpaces } from "./shell/ShellSpaces.js"
import { chooseLayers, overallState, shellSummary, spaceActivities } from "./shell/shellLayers.js"
import { SPACES_CLOSED, spaceRows, workingBySpace, type SpacesPick } from "./shell/shellSpaceRows.js"
import { useShellState } from "./shell/useShellState.js"

interface SpacesHomeProps {
  spaces: readonly Space[]
  agents: readonly Agent[]
  messages: readonly Message[]
  asks: readonly PendingPermission[]
  decisions: readonly Decision[]
  cards: Parameters<typeof projectLines>[0]["cards"]
  deskId: string | null
  onOpenSpace: (spaceId: string) => void
}

// The Spaces tab: the shell on top (its layers, what needs you), then every space below it by scrolling.
export function SpacesHome(props: SpacesHomeProps) {
  const { spaces, agents, asks, decisions, deskId } = props
  const [scrolled, setScrolled] = useState(false)
  const [pick, setPick] = useState<SpacesPick>(SPACES_CLOSED)
  const projects = projectLines({ spaces, deskId, cards: props.cards, asks, decisions })
  const activities = useMemo(() => spaceActivities(projects, agents, workingBySpace(spaceRows({ spaces, agents, asks, decisions, deskId }))), [projects, agents, spaces, asks, decisions, deskId])
  const layers = useMemo(() => chooseLayers(activities), [activities])
  const state = useShellState(overallState(activities))
  return (
    <main className="channel spaces-home" aria-label="Spaces" data-scrolled={scrolled ? "1" : "0"} onScrollCapture={(event) => setScrolled((event.target as HTMLElement).scrollTop > 0)}>
      <ShellSpaces spaces={spaces} agents={agents} messages={props.messages} asks={asks} decisions={decisions} deskId={deskId} state={state} layers={layers} summary={shellSummary(activities)} onOpenSpace={props.onOpenSpace} pick={pick} onPick={setPick} />
    </main>
  )
}
