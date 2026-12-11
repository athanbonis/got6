import { randomBytes } from "node:crypto"
import { realpath } from "node:fs/promises"
import path from "node:path"

// One folder an integration prepared (such as an extension action's worktree), and the start arguments it asks for.
export interface IntegrationGrant {
  // Real path.
  folder: string
  // The agent the arguments are for, by its command name; other agents start without them.
  agent: string
  args: string[]
  // Who asked, as the owner reads it: "<extension> <action>".
  source: string
  // The extension action that asked, told when the agent starts.
  action?: { extension: string; id: string }
}

// A grant's arguments kept on its space, so every agent started or resumed there gets them.
export type SpaceLimits = Omit<IntegrationGrant, "folder">

type Accept = ((args: readonly string[]) => string[] | null) | undefined

const SOURCE = /^[A-Za-z0-9][A-Za-z0-9 .-]{0,59}$/
const AGENT = /^[a-z0-9][a-z0-9-]{0,39}$/
const MAX_ARGS = 16
const MAX_ARG = 16_000

// From spaces.json: the shape only; the agent's adapter checks the arguments again at each start.
export function parseSpaceLimits(value: unknown): SpaceLimits | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null
  const { source, agent, args } = value as Record<string, unknown>
  if (typeof source !== "string" || !SOURCE.test(source) || typeof agent !== "string" || !AGENT.test(agent)) return null
  if (!Array.isArray(args) || args.length === 0 || args.length > MAX_ARGS || !args.every((arg) => typeof arg === "string" && arg.length <= MAX_ARG)) return null
  return { source, agent, args: [...(args as string[])] }
}

// What a grant leaves on its space: only arguments its own agent's adapter accepts; null when there are none to keep.
export function vetLimits(grant: IntegrationGrant, accept: Accept): SpaceLimits | null {
  const args = grant.args.length > 0 && accept !== undefined ? accept(grant.args) : null
  return args === null || args.length === 0 ? null : parseSpaceLimits({ source: grant.source, agent: grant.agent, args })
}

// Lets exactly that folder become a space, and the next agent there start with those arguments, for a short while.
export interface IntegrationGrants {
  issue(grant: IntegrationGrant): string
  // The grant when the token is live and cwd really is its folder; null otherwise.
  find(token: unknown, cwd: string): Promise<IntegrationGrant | null>
  // Used up: the agent it was for has started.
  revoke(token: unknown): void
  // Drops every grant whose source matches, such as all of one extension's when it is turned off.
  revokeWhere(test: (grant: IntegrationGrant) => boolean): void
}

const TTL_MS = 10 * 60_000
const MAX_GRANTS = 50
const TOKEN = /^[0-9a-f]{32}$/

export function sameFolder(a: string, b: string): boolean {
  return path.relative(a, b) === ""
}

// The start arguments a grant gives an agent of this kind. "dropped": its kind cannot take them, so it starts without.
export type GrantedArgs = { ok: true; args: string[]; dropped: boolean } | { ok: false; error: "refused" }

export function grantedArgs(grant: Pick<IntegrationGrant, "agent" | "args">, kind: string, accept: Accept): GrantedArgs {
  if (grant.args.length === 0) return { ok: true, args: [], dropped: false }
  if (grant.agent !== kind || accept === undefined) return { ok: true, args: [], dropped: true }
  const args = accept(grant.args)
  return args === null ? { ok: false, error: "refused" } : { ok: true, args, dropped: false }
}

// A space's kept limits for an agent of this kind on resume: none without limits, null when its adapter refuses them.
export function spaceLimitArgs(limits: SpaceLimits | null, kind: string, accept: Accept): string[] | null {
  if (limits === null) return []
  const granted = grantedArgs(limits, kind, accept)
  return granted.ok ? granted.args : null
}

export function createIntegrationGrants(deps: { now?: () => number; ttlMs?: number } = {}): IntegrationGrants {
  const now = deps.now ?? Date.now
  const ttl = deps.ttlMs ?? TTL_MS
  const grants = new Map<string, { grant: IntegrationGrant; until: number }>()

  const prune = (): void => {
    for (const [token, entry] of grants) if (entry.until <= now()) grants.delete(token)
    // Oldest first, so a flood of prepares only drops the oldest.
    while (grants.size >= MAX_GRANTS) grants.delete(grants.keys().next().value as string)
  }

  return {
    issue(grant) {
      prune()
      const token = randomBytes(16).toString("hex")
      grants.set(token, { grant: { ...grant, args: [...grant.args] }, until: now() + ttl })
      return token
    },
    async find(token, cwd) {
      if (typeof token !== "string" || !TOKEN.test(token)) return null
      const entry = grants.get(token)
      if (!entry || entry.until <= now()) return null
      const real = await realpath(cwd).catch(() => null)
      return real !== null && sameFolder(real, entry.grant.folder) ? { ...entry.grant, args: [...entry.grant.args] } : null
    },
    revoke(token) {
      if (typeof token === "string") grants.delete(token)
    },
    revokeWhere(test) {
      for (const [token, entry] of grants) if (test(entry.grant)) grants.delete(token)
    },
  }
}
