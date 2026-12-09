import { apiFetch } from "./apiFetch.js"
import { isRecord } from "../../src/shared/guards.js"

export interface RepoNamesResult {
  key: string
  names: { name: string; kind: "file" | "top"; repo: string }[]
  truncated: boolean
}

const isName = (value: unknown): value is RepoNamesResult["names"][number] => isRecord(value) && typeof value.name === "string" && (value.kind === "file" || value.kind === "top") && typeof value.repo === "string"

// Names from a space's attached repos; null on any failure.
export async function fetchRepoNames(spaceId: string): Promise<RepoNamesResult | null> {
  try {
    const response = await apiFetch(`/api/spaces/${encodeURIComponent(spaceId)}/repo-names`)
    if (!response.ok) return null
    const body: unknown = await response.json()
    if (!isRecord(body) || typeof body.key !== "string" || typeof body.truncated !== "boolean" || !Array.isArray(body.names) || !body.names.every(isName)) return null
    return { key: body.key, names: body.names, truncated: body.truncated }
  } catch {
    return null
  }
}
