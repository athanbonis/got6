import { addMadeLinks, madeForRepos, type AutoLink } from "../../shared/autoLinks.js"
import { findMadeLinks } from "../../shared/replyLinks.js"
import type { Message } from "../../shared/types.js"
import type { EngineSpace } from "../engine/engine.js"
import type { SpaceHomes } from "./spaceHomes.js"

type Reply = Extract<Message, { kind: "reply" }>
type Source = { workspaceId: string; paneId: string; name: string }

// The GitHub repos a space uses, "owner/name" in lowercase; null when not known (repos/spaceRepos.ts makes it).
export type ReposOf = (space: EngineSpace) => Promise<string[] | null>

export interface SpaceAutoLinksDeps {
  spaceHomes: Pick<SpaceHomes, "editAutoLinks">
  spaceOf: (workspaceId: string) => EngineSpace | undefined
  // The lead desk's own chat never feeds Links.
  isLeadDesk: (workspaceId: string) => boolean
  // PR links the agent's own PR chip shows now.
  shownPrs: (paneId: string) => string[]
  // The repos the space uses; PR links of other repos are not added. null or absent: every PR is.
  reposOf?: ReposOf
  addNote: (source: Source, text: string) => Promise<void>
  // A PR was added: its status may be looked up.
  prAdded?: (space: EngineSpace) => void
}

// "A", "A and B", "A, B and C".
export function addedNote(added: readonly AutoLink[]): string | null {
  const labels = added.map((link) => link.label)
  if (labels.length === 0) return null
  const list = labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`
  return `Added ${list} to Links`
}

// After a reply is stored: adds the links it says the agent made to the space's Links. Never types anywhere.
export function createSpaceAutoLinks(deps: SpaceAutoLinksDeps): { replyStored: (message: Message) => Promise<void> } {
  const replyStored = async (message: Message): Promise<void> => {
    if (message.kind !== "reply" || message.interim === true || deps.isLeadDesk(message.workspaceId)) return
    const space = deps.spaceOf(message.workspaceId)
    if (space === undefined) return
    const found = findMadeLinks(message.text, { shownPrs: deps.shownPrs(message.paneId) })
    const made = madeForRepos(found, (await deps.reposOf?.(space)) ?? [])
    if (made.length === 0) return
    let added: AutoLink[] = []
    await deps.spaceHomes.editAutoLinks(space, (current) => {
      const result = addMadeLinks(current.auto, current.links, made, sourceOf(message))
      added = result.added
      return added.length === 0 ? null : { auto: result.state }
    })
    const note = addedNote(added)
    if (note === null) return
    await deps.addNote({ workspaceId: message.workspaceId, paneId: message.paneId, name: message.agentName }, note)
    if (added.some((link) => made.find((candidate) => candidate.url === link.url)?.kind === "pr")) deps.prAdded?.(space)
  }
  return {
    replyStored: (message) => replyStored(message).catch(() => undefined),
  }
}

function sourceOf(message: Reply): AutoLink["auto"] {
  return { paneId: message.paneId, agentName: message.agentName, messageId: message.id, at: message.at }
}
