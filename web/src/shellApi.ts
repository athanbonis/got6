import { isRecord } from "../../src/shared/guards.js"
import { isShellRun, type ShellRun } from "../../src/shared/shellRun.js"
import { apiFetch } from "./apiFetch.js"
import { shellErrorFrom, type ShellError } from "./shellCommand.js"

export type ShellResult<T> = { ok: true; value: T } | { ok: false; error: ShellError }

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

async function call<T>(url: string, init: RequestInit, read: (body: unknown) => T | null): Promise<ShellResult<T>> {
  try {
    const response = await apiFetch(url, { cache: "no-store", ...init })
    const body = response.status === 204 ? null : await readJson(response)
    if (!response.ok) return { ok: false, error: shellErrorFrom(response.status, body) }
    const value = read(body)
    return value === null ? { ok: false, error: "failed" } : { ok: true, value }
  } catch {
    return { ok: false, error: "network" }
  }
}

const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

export function fetchShellRuns(spaceId: string): Promise<ShellResult<ShellRun[]>> {
  return call(`/api/spaces/${encodeURIComponent(spaceId)}/shell-runs`, {}, (body) => (isRecord(body) && Array.isArray(body.runs) && body.runs.every(isShellRun) ? body.runs : null))
}

// Where "!command" would run now; null when there is no folder.
export function fetchShellFolder(spaceId: string, paneId: string | null): Promise<ShellResult<{ folder: string | null }>> {
  const query = paneId === null ? "" : `?pane=${encodeURIComponent(paneId)}`
  return call(`/api/spaces/${encodeURIComponent(spaceId)}/shell-folder${query}`, {}, (body) => (isRecord(body) && (body.folder === null || typeof body.folder === "string") ? { folder: body.folder } : null))
}

export function startShellRun(spaceId: string, paneId: string | null, command: string): Promise<ShellResult<ShellRun>> {
  return call(`/api/spaces/${encodeURIComponent(spaceId)}/shell-runs`, post({ command, paneId }), (body) => (isShellRun(body) ? body : null))
}

export function stopShellRun(id: string): Promise<ShellResult<true>> {
  return call(`/api/shell-runs/${encodeURIComponent(id)}/stop`, { method: "POST" }, () => true)
}

export function fetchShellOutput(id: string): Promise<ShellResult<string>> {
  return call(`/api/shell-runs/${encodeURIComponent(id)}/output`, {}, (body) => (isRecord(body) && typeof body.text === "string" ? body.text : null))
}

export function sendShellRun(id: string, paneId: string): Promise<ShellResult<true>> {
  return call(`/api/shell-runs/${encodeURIComponent(id)}/send`, post({ paneId }), () => true)
}
