import { isRecord } from "../../src/shared/guards.js"
import { parseMatrix, type Matrix } from "../../src/shared/connections.js"
import { apiFetch } from "./apiFetch.js"

// Read only. Called when Settings > Connections opens and on "Check again"; never on a timer.
export async function fetchConnections(): Promise<Matrix | null> {
  try {
    const response = await apiFetch("/api/connections", { cache: "no-store" })
    const body: unknown = await response.json().catch(() => null)
    return response.ok && isRecord(body) ? parseMatrix(body.matrix) : null
  } catch {
    return null
  }
}
