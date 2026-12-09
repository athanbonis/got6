import { isRecord } from "../../src/shared/guards.js"
import { isGateViewData, type GateViewData } from "../../src/shared/prCard.js"
import { apiFetch } from "./apiFetch.js"

export type GateLoaded = { ok: true; view: GateViewData } | { ok: false; error: string }

export async function fetchGate(paneId: string): Promise<GateLoaded> {
  try {
    const response = await apiFetch(`/api/agents/${encodeURIComponent(paneId)}/gate`, { cache: "no-store" })
    const body: unknown = await response.json().catch(() => null)
    if (!response.ok) return { ok: false, error: response.status === 404 ? "no_checkout" : "failed" }
    return isGateViewData(body) ? { ok: true, view: body } : { ok: false, error: "failed" }
  } catch {
    return { ok: false, error: "failed" }
  }
}

// The owner's click: asks the agent once for the checks the repo does not already have. null when it went out.
export async function askGate(paneId: string, expectName: string): Promise<string | null> {
  try {
    const response = await apiFetch(`/api/agents/${encodeURIComponent(paneId)}/gate/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ expectName }) })
    if (response.ok) return null
    const body: unknown = await response.json().catch(() => null)
    return isRecord(body) && typeof body.error === "string" ? body.error : "failed"
  } catch {
    return "failed"
  }
}

const ERRORS: Readonly<Record<string, string>> = {
  busy: "Got6 is busy. Try again in a moment.",
  changed: "That agent changed. Reopen this.",
  not_idle: "The agent is busy. Try when it is idle.",
  not_found: "That agent is gone.",
  no_checkout: "No git checkout to read.",
}

export const gateErrorText = (error: string): string => ERRORS[error] ?? "Could not run the checks. Try again."
