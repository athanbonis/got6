import { apiFetch } from "./apiFetch.js"
import { parseLeadEngineView, type LeadEngineBody, type LeadEngineView } from "./leadEngineRow.js"

export async function fetchLeadEngine(): Promise<LeadEngineView | null> {
  try {
    const response = await apiFetch("/api/lead-desk/engine", { cache: "no-store" })
    if (!response.ok) return null
    return parseLeadEngineView(await response.json())
  } catch {
    return null
  }
}

// Short code on failure: the server's own, "refused" for a device that may not change it, "network" otherwise.
export async function saveLeadEngine(body: LeadEngineBody): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const response = await apiFetch("/api/lead-desk/engine", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    if (response.ok) return { ok: true }
    if (response.status === 403) return { ok: false, error: "refused" }
    const found: unknown = await response.json().catch(() => null)
    return { ok: false, error: typeof found === "object" && found !== null && "error" in found && typeof found.error === "string" ? found.error : "network" }
  } catch {
    return { ok: false, error: "network" }
  }
}
