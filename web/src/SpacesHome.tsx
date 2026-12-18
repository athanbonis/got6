import { useMemo, useState } from "react"
import type { Decision } from "../../src/shared/leadDesk.js"
import type { Agent, Message, PendingPermission, Space } from "../../src/shared/types.js"
import { projectLines } from "./leadChat.js"
import { ShellSpaces } from "./shell/ShellSpaces.js"
import { chooseLayers, overallState, shellSummary, spaceActivities, withAsks } from "./shell/shellLayers.js"
import { SPACES_CLOSED, spaceRows, workingBySpace, type SpacesPick } from "./shell/shellSpaceRows.js"
import { useShellState } from "./shell/useShellState.js"
import { useBackCloses } from "./useGraphList.js"

interface SpacesHomeProps {
  spaces: readonly Space[]
  agents: readonly Agent[]
  messages: readonly Message[]
  asks: readonly PendingPermission[]
  decisions: readonly Decision[]
  cards: Parameters<typeof projectLines>[0]["cards"]
  deskId: string | null
  onOpenSpace: (spaceId: string) => void
  onAllSpaces: () => void
}

// The Spaces tab: the shell with what needs you under it; a press opens its layers, a layer lists that space's agents.
export function SpacesHome(props: SpacesHomeProps) {
  const { spaces, agents, asks, decisions, deskId } = props
  const [pick, setPick] = useState<SpacesPick>(SPACES_CLOSED)
  // On a phone Back closes the layers first.
  useBackCloses(pick.open, () => setPick(SPACES_CLOSED))
  const projects = projectLines({ spaces, deskId, cards: props.cards, asks, decisions })
  const activities = useMemo(() => spaceActivities(projects, agents, workingBySpace(spaceRows({ spaces, agents, asks, decisions, deskId }))), [projects, agents, spaces, asks, decisions, deskId])
  const layers = useMemo(() => withAsks(chooseLayers(activities), asks.length), [activities, asks.length])
  const state = useShellState(overallState(activities, asks.length))
  return (
    <main className="channel spaces-home" aria-label="Spaces">
      <ShellSpaces spaces={spaces} agents={agents} messages={props.messages} asks={asks} decisions={decisions} deskId={deskId} state={state} layers={layers} summary={shellSummary(activities, asks.length)} onOpenSpace={props.onOpenSpace} pick={pick} onPick={setPick} onAllSpaces={props.onAllSpaces} />
    </main>
  )
}
