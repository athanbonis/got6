import type { GitRunner } from "../core/git.js"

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

// The suffix of a kept ref for `base` (refs/got6/kept/<name>): 1 for the bare name, n for <name>-n; null when it is not one of them.
function suffixOf(ref: string, base: string): number | null {
  if (ref === base) return 1
  const match = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-(\\d+)$`).exec(ref)
  return match === null ? null : Number.parseInt(match[1] ?? "", 10)
}

// The first ref free for a save of `target` under the agent's name: the bare ref, then -2, -3 and so on. A ref already at the same
// commit is reused. Earlier agents' kept work is never overwritten.
export async function freeKeptRef(git: GitRunner, repo: string, base: string, target: string): Promise<{ ref: string; reuse: boolean } | null> {
  for (let n = 1; n <= 500; n++) {
    const ref = n === 1 ? base : `${base}-${n}`
    const found = await git(repo, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])
    if (found.code === 1) return { ref, reuse: false }
    if (found.code !== 0) return null
    if (found.stdout.trim() === target) return { ref, reuse: true }
  }
  return null
}

// A bare name from from_kept takes the newest save: the highest suffix (the bare name counts as 1). A full ref, or none found, is as given.
export async function newestKeptRef(git: GitRunner, repo: string, given: string, ref: string): Promise<string> {
  if (given.startsWith(KEPT_PREFIX)) return ref
  const listed = await git(repo, ["for-each-ref", "--format=%(refname)", `${ref}`, `${ref}-*`])
  if (listed.code !== 0) return ref
  let best: { ref: string; n: number } | null = null
  for (const line of listed.stdout.split("\n")) {
    const n = suffixOf(line.trim(), ref)
    if (n !== null && (best === null || n > best.n)) best = { ref: line.trim(), n }
  }
  return best?.ref ?? ref
}
