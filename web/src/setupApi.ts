import type { AgentChoice } from "../../src/shared/agentChoices.js"
import type { CheckId, HooksView, SetupCheck, SetupProgress, SetupStep, StepOutcome } from "../../src/shared/firstRun.js"
import { parseProgress } from "../../src/shared/firstRun.js"
import { foundNotesFrom, foundProjectsFrom, isFoundProject, type FoundProject } from "../../src/shared/foundProjects.js"
import { isRecord } from "../../src/shared/guards.js"
import { apiFetch } from "./apiFetch.js"
import { fetchLeadEngine as fetchEngineView, saveLeadEngine as saveEngineChoice } from "./leadEngineApi.js"
import { choiceFrom, choicesFrom, leadEngineOf, type ChoicesAnswer, type LeadEngine, type LeadWay } from "./setupAgentsData.js"
import { hooksViewFrom, isCheck, setupViewFrom, type SetupView } from "./firstRun.js"

async function getJson(url: string): Promise<{ ok: boolean; status: number; body: unknown } | null> {
  try {
    const response = await apiFetch(url, { cache: "no-store" })
    const body: unknown = await response.json().catch(() => null)
    return { ok: response.ok, status: response.status, body }
  } catch {
    return null
  }
}

async function sendJson(method: "PUT" | "POST", url: string, payload: unknown): Promise<{ ok: boolean; status: number; body: unknown } | null> {
  try {
    const response = await apiFetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(payload) })
    const body: unknown = await response.json().catch(() => null)
    return { ok: response.ok, status: response.status, body }
  } catch {
    return null
  }
}

// null when setup is not there (an older server) or could not be read; the app then just opens.
export async function fetchSetup(): Promise<SetupView | null> {
  const result = await getJson("/api/setup")
  return result?.ok ? setupViewFrom(result.body) : null
}

export async function saveStep(step: SetupStep, outcome: StepOutcome): Promise<SetupProgress | null> {
  const result = await sendJson("PUT", "/api/setup/progress", { step, outcome })
  return result?.ok ? parseProgress(result.body) : null
}

export async function finishSetup(): Promise<SetupProgress | null> {
  const result = await sendJson("PUT", "/api/setup/progress", { finished: true })
  return result?.ok ? parseProgress(result.body) : null
}

export async function fetchCheck(id: CheckId): Promise<SetupCheck | null> {
  const result = await getJson(`/api/setup/checks/${id}`)
  return result?.ok && isCheck(result.body) && result.body.id === id ? result.body : null
}

// "Which agents do you use": every choice with its check, and the saved picks.
export async function fetchChoices(): Promise<ChoicesAnswer | null> {
  const result = await getJson("/api/setup/choices")
  return result?.ok ? choicesFrom(result.body) : null
}

export async function fetchChoice(id: string): Promise<AgentChoice | null> {
  const result = await getJson(`/api/setup/choices/${encodeURIComponent(id)}`)
  const choice = result?.ok ? choiceFrom(result.body) : null
  return choice?.id === id ? choice : null
}

export async function savePicks(picks: readonly string[]): Promise<boolean> {
  return (await sendJson("PUT", "/api/setup/picks", { picks }))?.ok === true
}

// What runs the lead, through the same calls as Settings' row. Only the PC may change it.
export async function fetchLeadEngine(): Promise<LeadEngine | null> {
  const view = await fetchEngineView()
  return view === null ? null : leadEngineOf(view)
}

export async function saveLeadEngine(way: LeadWay): Promise<boolean> {
  return (await saveEngineChoice({ kind: way.kind, provider: way.provider, model: null })).ok
}

export async function fetchHooks(): Promise<{ view: HooksView; manual: boolean } | null> {
  const result = await getJson("/api/setup/hooks")
  const view = result?.ok ? hooksViewFrom(result.body) : null
  if (!result || view === null) return null
  return { view, manual: isRecord(result.body) && result.body.manual === true }
}

// Removes the old entries; the page asked for a confirm first.
export async function applyHooks(): Promise<{ ok: true; view: HooksView; lines: string[] } | { ok: false; detail: string }> {
  const result = await sendJson("POST", "/api/setup/hooks", { confirm: true })
  if (result === null) return { ok: false, detail: "Could not reach Got6." }
  const body = result.body
  const view = hooksViewFrom(body)
  if (result.ok && isRecord(body) && view !== null && Array.isArray(body.lines)) {
    return { ok: true, view, lines: body.lines.filter((line): line is string => typeof line === "string") }
  }
  return { ok: false, detail: isRecord(body) && typeof body.detail === "string" ? body.detail : "Clean-up did not finish." }
}


// "Skip setup": the steps still open count as skipped and setup is finished; every default stays.
export async function skipAllSetup(shown: readonly SetupStep[]): Promise<SetupProgress | null> {
  const result = await sendJson("PUT", "/api/setup/progress", { skipAll: true, shown })
  return result?.ok ? parseProgress(result.body) : null
}

// Closing a dialog that opened by itself for new steps: those steps count as skipped.
export async function skipNewSetup(shown: readonly SetupStep[]): Promise<SetupProgress | null> {
  const result = await sendJson("PUT", "/api/setup/progress", { skipNew: true, shown })
  return result?.ok ? parseProgress(result.body) : null
}

// Folders agents worked in, offered as spaces; null when they could not be read.
// With the short lines the finder has for the owner.
export async function fetchFound(): Promise<{ projects: FoundProject[]; notes: string[] } | null> {
  const result = await getJson("/api/setup/projects")
  const projects = result?.ok ? foundProjectsFrom(result.body) : null
  return projects === null ? null : { projects, notes: foundNotesFrom(result?.body) }
}

export type FolderCheckError = "bad_folder" | "folder_refused" | "not_a_repo" | "network"
export type FolderCheckResult = { ok: true; project: FoundProject } | { ok: false; error: FolderCheckError }

// "Add a folder...": the server looks at the typed path, read only, and answers the row to offer.
export async function checkFolder(path: string): Promise<FolderCheckResult> {
  const result = await sendJson("POST", "/api/setup/folder-check", { path })
  if (result === null) return { ok: false, error: "network" }
  if (result.ok && isRecord(result.body) && isFoundProject(result.body.project)) return { ok: true, project: result.body.project }
  const code = isRecord(result.body) ? result.body.error : undefined
  return { ok: false, error: code === "folder_refused" || code === "not_a_repo" ? code : "bad_folder" }
}
