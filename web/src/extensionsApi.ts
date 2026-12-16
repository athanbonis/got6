import { isActionAnswer, isPanelsView, isSetupResult, type ExtensionSummary, type ExtensionsView, type PanelsView, type SetupResult } from "../../src/shared/extensions.js"
import { isRecord } from "../../src/shared/guards.js"
import { accessErrorOf, type AccessError } from "./access.js"
import { apiFetch } from "./apiFetch.js"
import type { PrepareResult } from "./extensionActions.js"

// Extensions (beta). Every call answers a short error code and, from the server, a message to show.
export type ExtensionsResult<T = object> = ({ ok: true } & T) | { ok: false; error: string; message?: string }

async function call<T>(url: string, method: string, body: unknown, read: (body: unknown) => T | null): Promise<ExtensionsResult<T>> {
  try {
    const response = await apiFetch(url, { method, cache: "no-store", ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
    const parsed: unknown = response.status === 204 ? null : await response.json().catch(() => null)
    if (!response.ok) {
      const error = isRecord(parsed) && typeof parsed.error === "string" ? parsed.error : "unknown"
      const message = isRecord(parsed) && typeof parsed.message === "string" ? parsed.message : undefined
      return { ok: false, error, ...(message === undefined ? {} : { message }) }
    }
    const value = read(parsed)
    return value === null ? { ok: false, error: "unknown" } : { ok: true, ...value }
  } catch {
    return { ok: false, error: "network" }
  }
}

const nothing = (): object => ({})

export function fetchExtensions(): Promise<ExtensionsResult<{ view: ExtensionsView }>> {
  return call("/api/extensions", "GET", undefined, (body) => (isRecord(body) && typeof body.enabled === "boolean" && Array.isArray(body.extensions) ? { view: { builtIn: [], ...body } as unknown as ExtensionsView } : null))
}

export function setBuiltInOn(name: string, on: boolean): Promise<ExtensionsResult> {
  return call(`/api/extensions/built-in/${encodeURIComponent(name)}/on`, "PUT", { on }, nothing)
}

export function setExtensionsEnabled(on: boolean): Promise<ExtensionsResult> {
  return call("/api/extensions/enabled", "PUT", { on }, nothing)
}

export function previewExtension(folder: string): Promise<ExtensionsResult<{ summary: ExtensionSummary; hash: string }>> {
  return call("/api/extensions/preview", "POST", { folder }, (body) => (isRecord(body) && isRecord(body.summary) && typeof body.hash === "string" ? { summary: body.summary as unknown as ExtensionSummary, hash: body.hash } : null))
}

export function installExtension(folder: string, hash: string): Promise<ExtensionsResult> {
  return call("/api/extensions", "POST", { folder, hash }, nothing)
}

export function setExtensionOn(name: string, on: boolean): Promise<ExtensionsResult> {
  return call(`/api/extensions/${encodeURIComponent(name)}/on`, "PUT", { on }, nothing)
}

export function removeExtension(name: string, data: "keep" | "delete"): Promise<ExtensionsResult> {
  return call(`/api/extensions/${encodeURIComponent(name)}/remove`, "POST", { data }, nothing)
}

export function saveExtensionSettings(name: string, values: Record<string, string>): Promise<ExtensionsResult> {
  return call(`/api/extensions/${encodeURIComponent(name)}/settings`, "PUT", { values }, nothing)
}

// Runs the action's command; nothing starts yet. The server's answer carries its own message on failure.
export async function prepareExtensionAction(extension: string, action: string, input: Record<string, unknown>, kind: string): Promise<PrepareResult> {
  try {
    const url = `/api/extensions/${encodeURIComponent(extension)}/actions/${encodeURIComponent(action)}`
    const response = await apiFetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ input, kind }) })
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    const body: unknown = await response.json().catch(() => null)
    if (isActionAnswer(body)) return body
    const error = isRecord(body) ? body.error : undefined
    return { ok: false, error: error === "extensions_off" || error === "invalid_body" ? error : "network" }
  } catch {
    return { ok: false, error: "network" }
  }
}

// Asks Got6 to run a panel again now; false when it could not be reached or refused.
export async function refreshPanel(name: string, panel: string): Promise<boolean> {
  try {
    const response = await apiFetch(`/api/extensions/${encodeURIComponent(name)}/panels/${encodeURIComponent(panel)}/refresh`, { method: "POST" })
    return response.status === 204
  } catch {
    return false
  }
}

// Runs the extension's setup; it may take minutes (installing, signing in). The answer carries its own message.
export async function runExtensionSetup(name: string, confirmed: readonly string[]): Promise<SetupResult | { ok: false; error: "network" | AccessError | "extensions_off" | "invalid_body" }> {
  try {
    const response = await apiFetch(`/api/extensions/${encodeURIComponent(name)}/setup`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirmed }) })
    const access = accessErrorOf(response.status)
    if (access !== null) return { ok: false, error: access }
    const body: unknown = await response.json().catch(() => null)
    if (isSetupResult(body)) return body
    const error = isRecord(body) ? body.error : undefined
    return { ok: false, error: error === "extensions_off" || error === "invalid_body" ? error : "network" }
  } catch {
    return { ok: false, error: "network" }
  }
}

// null when the server could not be reached or answered something else.
export async function fetchPanels(): Promise<PanelsView | null> {
  const result = await call("/api/extensions/panels", "GET", undefined, (body) => (isPanelsView(body) ? { view: body } : null))
  return result.ok ? result.view : null
}
