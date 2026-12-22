import { isRecord } from "../../src/shared/guards.js"
import type { ResearchBudget, ResearchState } from "../../src/shared/research.js"
import { apiFetch } from "./apiFetch.js"

// Research first's calls: the runs and the switch, and the owner's taps.

export type ResearchPage = ResearchState & { on: boolean }

export async function loadResearch(): Promise<ResearchPage | null> {
  try {
    const response = await apiFetch("/api/research")
    const body: unknown = response.ok ? await response.json() : null
    return isRecord(body) && Array.isArray(body.runs) && isRecord(body.budget) ? (body as unknown as ResearchPage) : null
  } catch {
    return null
  }
}

export type ResearchResult = { ok: true } | { ok: false; error: string }

async function call(method: string, url: string, body: unknown): Promise<ResearchResult> {
  try {
    const response = await apiFetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    if (response.ok) return { ok: true }
    const data: unknown = await response.json().catch(() => null)
    const text = isRecord(data) && typeof data.text === "string" ? data.text : isRecord(data) && typeof data.error === "string" ? data.error : "failed"
    return { ok: false, error: text }
  } catch {
    return { ok: false, error: "network" }
  }
}

export const armResearch = (budget: ResearchBudget | null): Promise<ResearchResult> => call("POST", "/api/research/arm", { budget })
export const setResearchDefault = (budget: ResearchBudget): Promise<ResearchResult> => call("PUT", "/api/research/default", { budget })
export const chooseResearch = (id: string, choice: "research" | "build"): Promise<ResearchResult> => call("POST", `/api/research/${encodeURIComponent(id)}/choice`, { choice })
export const stopResearch = (id: string): Promise<ResearchResult> => call("POST", `/api/research/${encodeURIComponent(id)}/stop`, {})
export const moreResearch = (id: string): Promise<ResearchResult> => call("POST", `/api/research/${encodeURIComponent(id)}/more`, {})
