import { isEmptyAbout, type SpaceAbout } from "../../shared/spaceAbout.js"

type PaneAgent = { paneId: string; workspaceId: string }

// The space's topic and links, for the first prompt a new agent gets; null when there is nothing to say.
export function spaceContextText(spaceLabel: string, about: SpaceAbout): string | null {
  if (isEmptyAbout(about)) return null
  const lines = [about.topic === "" ? `About this space (${spaceLabel}):` : `About this space (${spaceLabel}): ${about.topic}`]
  if (about.links.length > 0) lines.push("Links:", ...about.links.map((link) => (link.label === "" ? `- ${link.url}` : `- ${link.label}: ${link.url}`)))
  return lines.join("\n")
}

export const RECORD_DECISION_LINE = "When you and the owner settle something in chat, add it to the space's decisions with record_decision."

// The space's last decisions, and for kinds with Got6's tools how to add one; null when there is nothing to say.
export function decisionsContextText(recent: string | null, canRecord: boolean): string | null {
  const parts = [recent, canRecord ? RECORD_DECISION_LINE : null].filter((part) => part !== null)
  return parts.length === 0 ? null : parts.join("\n")
}

// Spaces as folders (beta): for an agent that starts in a plain space folder, its repos and how it gets a worktree in one.
export function folderSpaceText(repos: readonly { name: string; path: string }[], howTo: string | null): string {
  const notes = "You work in this space's folder. SPACE.md here has the owner's notes for this space; only the owner edits it, so suggest changes in chat."
  if (repos.length === 0) return `${notes} No repos are attached to this space yet.`
  const list = ["Repos attached to this space (read them freely; never edit their main checkouts):", ...repos.map((repo) => `- ${repo.name}: ${repo.path}`)]
  return [notes, list.join("\n"), howTo, howTo === null ? null : WORK_IN_WORKTREE].filter((part) => part !== null).join("\n\n")
}

// This folder is not a repo, so repo commands run from inside the worktree.
const WORK_IN_WORKTREE =
  "Once you have a worktree, run repo commands (git, tests, builds, code reviews) from inside it, e.g. `cd <worktree>` in the shell. Commands that look at 'the current repo' use the folder your session started in; if one can't see your worktree, ask the owner or review the diff by hand."

// A clone inside a worktree blocks its removal; Extra repos clone outside it.
export const NO_NESTED_CLONES = "Don't clone other repos inside your worktree; ask the owner to add them under this space's Extra repos instead."

export interface StartContext {
  started(agent: PaneAgent): void
  // True once for an agent the app started; the caller must not await between take and typing.
  take(agent: PaneAgent): boolean
  // For a send the engine definitely refused, so the next one still carries it.
  giveBack(agent: PaneAgent): void
}

// A pane id is reused only after its pane is gone, and an unused entry is not worth keeping long.
const MAX_AGE_MS = 24 * 60 * 60_000
const MAX_ENTRIES = 100

// Agents the app started that have not had a prompt from it yet.
export function createStartContext(now: () => number = Date.now): StartContext {
  const waiting = new Map<string, { workspaceId: string; at: number }>()
  const prune = (): void => {
    for (const [paneId, entry] of waiting) if (now() - entry.at > MAX_AGE_MS) waiting.delete(paneId)
  }
  const add = (agent: PaneAgent): void => {
    prune()
    waiting.delete(agent.paneId)
    waiting.set(agent.paneId, { workspaceId: agent.workspaceId, at: now() })
    // Map keeps insertion order, so the first key is the oldest.
    if (waiting.size > MAX_ENTRIES) waiting.delete(waiting.keys().next().value ?? "")
  }
  return {
    started: add,
    take(agent) {
      prune()
      const entry = waiting.get(agent.paneId)
      if (entry === undefined || entry.workspaceId !== agent.workspaceId) return false
      waiting.delete(agent.paneId)
      return true
    },
    giveBack: add,
  }
}
