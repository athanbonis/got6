import { isAgentChanges, isFileDiff, type AgentChanges, type FileDiff } from "../../src/shared/changes.js"
import { apiFetch } from "./apiFetch.js"
import { changesErrorFrom, type ChangesError } from "./changesView.js"

export type Loaded<T> = { ok: true; value: T } | { ok: false; error: ChangesError }

async function load<T>(url: string, isValue: (value: unknown) => value is T): Promise<Loaded<T>> {
  try {
    const response = await apiFetch(url, { cache: "no-store" })
    const body: unknown = await response.json().catch(() => null)
    if (!response.ok) return { ok: false, error: changesErrorFrom(response.status, body) }
    return isValue(body) ? { ok: true, value: body } : { ok: false, error: "failed" }
  } catch {
    return { ok: false, error: "failed" }
  }
}

export function fetchChanges(paneId: string): Promise<Loaded<AgentChanges>> {
  return load(`/api/agents/${encodeURIComponent(paneId)}/changes`, isAgentChanges)
}

export function fetchFileDiff(paneId: string, path: string): Promise<Loaded<FileDiff>> {
  return load(`/api/agents/${encodeURIComponent(paneId)}/changes/file?path=${encodeURIComponent(path)}`, isFileDiff)
}
