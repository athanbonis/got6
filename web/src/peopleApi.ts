import { isRecord } from "../../src/shared/guards.js"
import type { PeopleView, Person, PersonInput } from "../../src/shared/people.js"
import { apiFetch } from "./apiFetch.js"

// People. Every call answers a short error code; people.ts turns codes into text.
export type PeopleResult<T = object> = ({ ok: true } & T) | { ok: false; error: string; reason?: string }

async function call<T>(url: string, method: string, body: unknown, read: (body: unknown) => T | null): Promise<PeopleResult<T>> {
  try {
    const response = await apiFetch(url, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
    const parsed: unknown = response.status === 204 ? null : await response.json().catch(() => null)
    if (!response.ok) {
      const error = isRecord(parsed) && typeof parsed.error === "string" ? parsed.error : "unknown"
      const reason = isRecord(parsed) && typeof parsed.reason === "string" ? parsed.reason : undefined
      return { ok: false, error, ...(reason === undefined ? {} : { reason }) }
    }
    const value = read(parsed)
    return value === null ? { ok: false, error: "unknown" } : { ok: true, ...value }
  } catch {
    return { ok: false, error: "network" }
  }
}

const nothing = (): object => ({})

function personFrom(body: unknown): { person: Person } | null {
  return isRecord(body) && isRecord(body.person) && typeof body.person.id === "string" ? { person: body.person as unknown as Person } : null
}

export function fetchPeople(): Promise<PeopleResult<{ view: PeopleView }>> {
  return call("/api/people", "GET", undefined, (body) => (isRecord(body) && Array.isArray(body.people) ? { view: body as unknown as PeopleView } : null))
}

export function savePerson(id: string | null, input: PersonInput): Promise<PeopleResult<{ person: Person }>> {
  return id === null ? call("/api/people", "POST", input, personFrom) : call(`/api/people/${encodeURIComponent(id)}`, "PUT", input, personFrom)
}

export function removePerson(id: string): Promise<PeopleResult> {
  return call(`/api/people/${encodeURIComponent(id)}`, "DELETE", undefined, nothing)
}

export function fetchMemory(id: string): Promise<PeopleResult<{ text: string }>> {
  return call(`/api/people/${encodeURIComponent(id)}/memory`, "GET", undefined, (body) => (isRecord(body) && typeof body.text === "string" ? { text: body.text } : null))
}

export function saveMemory(id: string, text: string): Promise<PeopleResult> {
  return call(`/api/people/${encodeURIComponent(id)}/memory`, "PUT", { text }, nothing)
}

// The normal start route, naming the person; the server checks the person's spaces.
export function startJob(workspaceId: string, name: string, kind: string, worktree: boolean, personId: string): Promise<PeopleResult<{ paneId: string }>> {
  return call(`/api/spaces/${encodeURIComponent(workspaceId)}/agents`, "POST", { name, kind, worktree, personId }, (body) => (isRecord(body) && typeof body.paneId === "string" ? { paneId: body.paneId } : null))
}

export function askHandoff(paneId: string): Promise<PeopleResult> {
  return call(`/api/agents/${encodeURIComponent(paneId)}/handoff`, "POST", undefined, nothing)
}
