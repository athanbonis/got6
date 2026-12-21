import { madeForRepos } from "../../shared/autoLinks.js"
import { linkInfo } from "../../shared/linkKinds.js"
import type { MadeLink } from "../../shared/replyLinks.js"
import type { EngineSpace } from "../engine/engine.js"
import { canonicalPrUrl } from "../prs/prStatus.js"
import type { ReposOf } from "./spaceAutoLinks.js"
import type { PrWatchList, WatchEntry } from "./prWatchList.js"

// PRs that belong to an agent without its reply saying it made them: the ones the lead tasks it with, and the one its
// branch has (its PR chip). They go into the space's watch list (not Links, which are the owner's), so the PR watch
// looks at them and tells that agent too. Agent-neutral.

const PR_URL = /https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d{1,9}/g
const MAX_PER_TASK = 3

export interface ClaimAgent {
  paneId: string
  workspaceId: string
  name: string
}

// The GitHub PR addresses in a text, each once, at most 3.
export function prLinksInText(text: string): MadeLink[] {
  const found: MadeLink[] = []
  for (const match of text.matchAll(PR_URL)) {
    const url = canonicalPrUrl(match[0])
    const info = url === null ? null : linkInfo(url)
    if (url === null || info === null || info.key === null || info.kind !== "pr" || found.some((link) => link.key === info.key)) continue
    found.push({ url, key: info.key, kind: "pr", label: info.short, repo: info.repo })
    if (found.length >= MAX_PER_TASK) break
  }
  return found
}

export interface PrClaimsDeps {
  watch: Pick<PrWatchList, "of" | "claim">
  spaceOf: (workspaceId: string) => EngineSpace | undefined
  isLeadDesk: (workspaceId: string) => boolean
  // An agent that still runs: a pushed PR moves only from an agent that is gone.
  live: (paneId: string) => boolean
  reposOf?: ReposOf
  prAdded?: (space: EngineSpace) => void
  now: () => number
}

export interface PrClaims {
  // The lead sent this agent a task: its PRs are the agent's now.
  taskSent(agent: ClaimAgent, text: string, messageId?: string | null): Promise<void>
  // The agent's branch has this PR.
  pushed(agent: ClaimAgent, url: string): Promise<void>
}

export function createPrClaims(deps: PrClaimsDeps): PrClaims {
  const claim = async (agent: ClaimAgent, made: readonly MadeLink[], move: (entry: WatchEntry) => boolean): Promise<void> => {
    if (made.length === 0 || deps.isLeadDesk(agent.workspaceId)) return
    const space = deps.spaceOf(agent.workspaceId)
    if (space === undefined) return
    const own = madeForRepos(made, (await deps.reposOf?.(space)) ?? [])
    if (own.length === 0) return
    const added = deps.watch.claim(space.id, own, { paneId: agent.paneId, name: agent.name }, new Date(deps.now()).toISOString(), move)
    if (added.length > 0) deps.prAdded?.(space)
  }
  return {
    taskSent: (agent, text) => claim(agent, prLinksInText(text), () => true).catch(() => undefined),
    pushed: async (agent, url) => {
      const made = prLinksInText(url)
      // Already this agent's, or a live agent's: nothing to do, without reading the repos.
      const space = deps.spaceOf(agent.workspaceId)
      const key = made[0]?.key
      if (space === undefined || key === undefined) return
      const there = deps.watch.of(space.id).find((entry) => entry.key === key)
      if (there !== undefined && (there.paneId === agent.paneId || deps.live(there.paneId))) return
      await claim(agent, made, (entry) => !deps.live(entry.paneId)).catch(() => undefined)
    },
  }
}
