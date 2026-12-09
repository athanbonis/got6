import { apiFetch } from "./apiFetch.js"
import { readLeftovers, type LeftoverList } from "./leftoverView.js"

type Target = { pid: number; startMs: number }

export async function fetchLeftovers(): Promise<LeftoverList | null> {
  try {
    const response = await apiFetch("/api/leftovers", { cache: "no-store" })
    return response.ok ? readLeftovers(await response.json()) : null
  } catch {
    return null
  }
}

// True when the server did it.
async function post(url: string, body: unknown): Promise<boolean> {
  try {
    const response = await apiFetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    return response.ok
  } catch {
    return false
  }
}

const pick = (items: readonly Target[]): { processes: Target[] } => ({ processes: items.map((item) => ({ pid: item.pid, startMs: item.startMs })) })

export const keepLeftover = (item: Target): Promise<boolean> => post("/api/leftovers/keep", { pid: item.pid, startMs: item.startMs })
export const stopLeftover = (item: Target): Promise<boolean> => post("/api/leftovers/stop", { pid: item.pid, startMs: item.startMs })
export const stopOrphans = (items: readonly Target[]): Promise<boolean> => post("/api/leftovers/orphans/stop", pick(items))
export const stopAllLeftovers = (items: readonly Target[]): Promise<boolean> => post("/api/leftovers/stop-all", pick(items))
export const leaveOrphans = (items: readonly Target[]): Promise<boolean> => post("/api/leftovers/orphans/leave", pick(items))
