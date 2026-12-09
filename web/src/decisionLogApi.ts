import { isRecord } from "../../src/shared/guards.js"
import type { LogRow, LogView, LogWarning } from "../../src/shared/decisionLogView.js"
import { apiFetch } from "./apiFetch.js"

// The Decisions tab's log: read-only, one request. null when it could not be fetched.
export async function fetchDecisionLog(): Promise<LogView | null> {
  try {
    const response = await apiFetch("/api/lead-desk/decisions-log")
    if (!response.ok) return null
    const body: unknown = await response.json()
    if (!isRecord(body) || !Array.isArray(body.rows) || !Array.isArray(body.warnings)) return null
    return { rows: body.rows as LogRow[], warnings: body.warnings as LogWarning[] }
  } catch {
    return null
  }
}
