import type { AccountChoiceView } from "../../src/shared/accounts.js"
import { apiFetch } from "./apiFetch.js"
import { isRecord } from "../../src/shared/guards.js"
import type { PlacePick, SwitchDone } from "../../src/shared/place.js"

// The model picker's calls: where agents can run, where one runs now, OpenRouter's live list, and the switch.

export type PlaceState = "ready" | "signed-out" | "off" | "not-set-up" | "not-installed"

export interface PlaceView {
  key: string
  kind: string
  provider: string | null
  label: string
  chip: string
  detail: string
  state: PlaceState
  models: "kind" | "live" | "fixed"
  fixedModels?: string[]
  untried?: true
}

export interface AgentPlace {
  current: PlacePick
  // The current model's name, for one the kind's list may not have; absent from an older server.
  modelLabel?: string | null
  queued: PlacePick | null
  // The account a queued switch moves to; absent from an older server.
  queuedAccount?: string | null
  lead: boolean
  busy: boolean
  // The account row (2 or more accounts on its kind's own login); absent from an older server.
  accounts?: AccountChoiceView | null
}

export interface LiveModel {
  id: string
  name: string
  inM: number | null
  outM: number | null
  usable: boolean
}

export type SwitchError = "network" | "agent_busy" | "not_ready" | "changed" | "already" | "bad_model" | "bad_effort" | "failed"
export type PlaceSwitchResult = { ok: true; done: SwitchDone } | { ok: false; error: SwitchError; note: string | null }

async function getJson(url: string): Promise<unknown> {
  try {
    const response = await apiFetch(url)
    return response.ok ? await response.json() : null
  } catch {
    return null
  }
}

export async function loadPlaces(): Promise<PlaceView[] | null> {
  const body = await getJson("/api/places")
  return isRecord(body) && Array.isArray(body.places) ? (body.places as PlaceView[]) : null
}

export async function loadAgentPlace(paneId: string): Promise<AgentPlace | null> {
  const body = await getJson(`/api/agents/${encodeURIComponent(paneId)}/place`)
  return isRecord(body) && isRecord(body.current) ? (body as unknown as AgentPlace) : null
}

export async function loadLiveModels(provider: string): Promise<{ models: LiveModel[]; checkedAt: number } | null> {
  const body = await getJson(`/api/providers/${encodeURIComponent(provider)}/models`)
  return isRecord(body) && Array.isArray(body.models) && typeof body.checkedAt === "number" ? { models: body.models as LiveModel[], checkedAt: body.checkedAt } : null
}

const KNOWN: readonly SwitchError[] = ["agent_busy", "not_ready", "changed", "already", "bad_model", "bad_effort"]

export function switchResultFrom(status: number, body: unknown): PlaceSwitchResult {
  if (status >= 200 && status < 300 && isRecord(body) && typeof body.done === "string") return { ok: true, done: body.done as SwitchDone }
  const error = isRecord(body) && KNOWN.includes(body.error as SwitchError) ? (body.error as SwitchError) : "failed"
  return { ok: false, error, note: isRecord(body) && typeof body.note === "string" ? body.note : null }
}

// expectName is the name the owner saw; the server refuses if the pane now holds another agent.
// account: another account of the kind's own login (an id or "usual"); a fresh session with a handover note.
export async function switchPlace(paneId: string, expectName: string, pick: PlacePick, afterTurn: boolean, account?: string): Promise<PlaceSwitchResult> {
  try {
    const response = await apiFetch(`/api/agents/${encodeURIComponent(paneId)}/place`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectName, ...pick, ...(afterTurn ? { when: "after-turn" } : {}), ...(account === undefined ? {} : { account }) }),
    })
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      // Not JSON: the status decides.
    }
    return switchResultFrom(response.status, body)
  } catch {
    return { ok: false, error: "network", note: null }
  }
}
