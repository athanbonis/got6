import type { AutoLinkView } from "../../src/shared/autoLinks.js"
import type { SpaceLink } from "../../src/shared/spaceAbout.js"
import type { Space } from "../../src/shared/types.js"
import type { TopicVersion } from "../../src/shared/topicHistory.js"
import { hashFor } from "./route.js"

export interface AutoIds {
  seen: string[]
  kept: string[]
}

function allAuto(space: Pick<Space, "autoLinks" | "moreLinks">): AutoLinkView[] {
  return [...(space.autoLinks ?? []), ...(space.moreLinks ?? [])]
}

// Every auto link the page shows is seen; all but the removed one are kept.
export function autoIdsWithout(space: Pick<Space, "autoLinks" | "moreLinks">, removed: string | null): AutoIds {
  const seen = allAuto(space).map((link) => link.id)
  return { seen, kept: seen.filter((id) => id !== removed) }
}

// Editing an auto link's label makes it the owner's: it joins the owner's links and leaves the auto list.
export function ownedLinks(links: readonly SpaceLink[], link: Pick<AutoLinkView, "url">, label: string): SpaceLink[] {
  return [...links, { label, url: link.url }]
}

// Opens the reply the link came from.
export function replyHref(spaceId: string, link: Pick<AutoLinkView, "messageId">): string {
  return hashFor({ view: "activity", item: { spaceId, messageId: link.messageId } })
}

export function addedByText(link: Pick<AutoLinkView, "by">): string {
  return `added by ${link.by}`
}

// "Restore previous" puts back the newest earlier version; null when there is none.
export function previousTopic(history: readonly TopicVersion[] | undefined): TopicVersion | null {
  return history?.[0] ?? null
}

export function versionText(version: TopicVersion): string {
  return version.text === "" ? "(empty)" : version.text
}
