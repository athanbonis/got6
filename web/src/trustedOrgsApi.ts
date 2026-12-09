import { isRecord } from "../../src/shared/guards.js"
import { checkOwnerName } from "../../src/shared/repoSpec.js"
import { apiFetch } from "./apiFetch.js"

export interface RepoTrustView {
  on: boolean
  // The GitHub owner Got6 cloned the space from, for "Trust everything from <org>"; null when unknown.
  org: string | null
  // The names of the org's other untrusted spaces that would be trusted too.
  also: string[]
}

const MAX_ALSO = 50

export const orgTrustConfirm = (org: string, also: readonly string[] = []): string =>
  `Sure? ${also.length === 0 ? "" : `This also trusts ${also.join(", ")}. `}New clones from ${org} then start trusted too, and their hooks run as you.`

export function parseRepoTrust(body: unknown): RepoTrustView | null {
  if (!isRecord(body) || typeof body.on !== "boolean") return null
  const also = Array.isArray(body.also) ? body.also.filter((name): name is string => typeof name === "string").slice(0, MAX_ALSO) : []
  return { on: body.on, org: checkOwnerName(body.org), also }
}

export function parseTrustedOrgs(body: unknown): string[] | null {
  if (!isRecord(body) || !Array.isArray(body.orgs)) return null
  return body.orgs.flatMap((org) => {
    const checked = checkOwnerName(org)
    return checked === null ? [] : [checked]
  })
}

export async function fetchTrustedOrgs(): Promise<string[] | null> {
  try {
    const response = await apiFetch("/api/trusted-orgs", { cache: "no-store" })
    return response.ok ? parseTrustedOrgs(await response.json()) : null
  } catch {
    return null
  }
}

export async function removeTrustedOrg(org: string): Promise<boolean> {
  try {
    const response = await apiFetch(`/api/trusted-orgs/${encodeURIComponent(org)}`, { method: "DELETE" })
    return response.ok || response.status === 404
  } catch {
    return false
  }
}

// Adds the space's own org (the server reads it from the repo) and trusts the space.
export async function trustSpaceOrg(workspaceId: string): Promise<boolean> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(workspaceId)}/trust-org`, { method: "POST" })
    return response.ok
  } catch {
    return false
  }
}
