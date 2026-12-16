import { useMemo } from "react"
import type { Agent, Message, Space } from "../../src/shared/types.js"
import { jobGroups, overviewChips, type OverviewChip } from "./progress.js"

const NO_KINDS: Readonly<Record<string, string>> = {}

// The one source for the Lead strip and the phone's ring, so both always agree.
export function useOverviewChips(spaces: readonly Space[], agents: readonly Agent[], messages: readonly Message[], deskId: string | null): OverviewChip[] {
  return useMemo(() => overviewChips(spaces, jobGroups(agents, messages, NO_KINDS, Date.now()), deskId), [spaces, agents, messages, deskId])
}
