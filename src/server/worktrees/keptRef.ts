// Where an ended agent's worktree state is saved: refs/got6/kept/<agent name>. Pure; agent-neutral.

export const KEPT_PREFIX = "refs/got6/kept/"

// Agent names are letters, digits, dots, dashes and underscores already; anything else is made safe, never empty.
export function keptRefFor(agentName: string): string {
  const safe = agentName
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/^[.-]+/, "")
    .replace(/\.lock$/i, "-lock")
    .replace(/[.]+$/, "")
  return `${KEPT_PREFIX}${safe === "" ? "agent" : safe}`
}

// What start_agent's from_kept names: the agent's name or the full ref. null when it is not a kept ref.
export function parseKeptRef(value: string): string | null {
  const name = value.startsWith(KEPT_PREFIX) ? value.slice(KEPT_PREFIX.length) : value
  if (name === "" || name.length > 80) return null
  const ref = keptRefFor(name)
  return ref === `${KEPT_PREFIX}${name}` ? ref : null
}
