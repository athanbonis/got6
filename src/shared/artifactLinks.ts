// claude.ai artifacts an agent created or updated in a turn (Claude agents only, see docs/engines.md). Agent-neutral
// shape: a link, its title and what the turn did. The artifact stays private to the account until shared from its page,
// so Got6 says "created" or "updated", never "published".

export interface ArtifactLink {
  url: string
  title: string
  verb: "created" | "updated"
}

const MAX_LINKS = 10
const MAX_TITLE = 120
// Only claude.ai artifact pages: https://claude.ai/artifact/<id>, nothing else after the id.
const ARTIFACT_URL = /^https:\/\/claude\.ai\/artifact\/[A-Za-z0-9_-]{1,128}$/

export function isArtifactUrl(value: unknown): value is string {
  return typeof value === "string" && ARTIFACT_URL.test(value)
}

export function artifactTitle(value: unknown): string {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : ""
  return text.length > MAX_TITLE ? `${text.slice(0, MAX_TITLE - 1)}…` : text
}

// A turn's links, one per url: a later call for the same artifact replaces the earlier one, and "created" stays.
export function addArtifactLink(links: readonly ArtifactLink[], link: ArtifactLink): ArtifactLink[] {
  const before = links.find((item) => item.url === link.url)
  const merged: ArtifactLink = before === undefined ? link : { url: link.url, title: link.title || before.title, verb: before.verb === "created" ? "created" : link.verb }
  return [...links.filter((item) => item.url !== link.url), merged].slice(-MAX_LINKS)
}

// Stored links read back defensively.
export function artifactLinksOf(value: unknown): ArtifactLink[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item): ArtifactLink[] => {
    if (typeof item !== "object" || item === null) return []
    const { url, title, verb } = item as Record<string, unknown>
    if (!isArtifactUrl(url) || (verb !== "created" && verb !== "updated")) return []
    return [{ url, title: artifactTitle(title), verb }]
  }).slice(-MAX_LINKS)
}

// The newest links an agent's replies carry, newest last, one per url: for the lead's status.
export function recentArtifactLinks(replies: readonly { artifacts?: readonly ArtifactLink[] }[], limit = 3): ArtifactLink[] {
  let links: ArtifactLink[] = []
  for (const reply of replies) for (const link of reply.artifacts ?? []) links = addArtifactLink(links, link)
  return links.slice(-limit)
}

// " · artifacts: Title https://claude.ai/artifact/x (created); ..." for the lead's status line; "" when none.
export function artifactsStatusText(links: readonly ArtifactLink[]): string {
  if (links.length === 0) return ""
  return ` · claude.ai artifacts (private until shared): ${links.map((link) => `${link.title === "" ? "untitled" : link.title} ${link.url} (${link.verb})`).join("; ")}`
}

// The chip's second line: what the turn did, and that it is private until shared.
export function artifactChipLine(link: Pick<ArtifactLink, "verb">): string {
  return `${link.verb === "created" ? "Created" : "Updated"} on claude.ai · private until shared`
}
