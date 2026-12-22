import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isAvatarChoice, type AvatarChoice } from "../../shared/avatars.js"
import { isRecord } from "../../shared/guards.js"
import { isRole, type Role } from "../../shared/roleModels.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// Pane ids are reused, so a setting counts only while the agent name still matches.
export interface AgentKey {
  paneId: string
  name: string
}

export interface AgentSettings {
  delegate(agent: AgentKey): boolean
  setDelegate(agent: AgentKey, on: boolean): Promise<void>
  // The model id chosen at start, or last confirmed after a switch.
  model(agent: AgentKey): string | null
  // null: back to the kind's own default (a switch to another kind or a provider).
  setModel(agent: AgentKey, model: string | null): Promise<void>
  // The effort level chosen at start or switched to; null means the agent's own default.
  effort(agent: AgentKey): string | null
  setEffort(agent: AgentKey, effort: string | null): Promise<void>
  // The picked avatar or initials; null means the default picked from the name.
  avatar(agent: AgentKey): AvatarChoice | null
  setAvatar(agent: AgentKey, avatar: AvatarChoice | null): Promise<void>
  // Marked "mine" by the owner: read-only to the lead.
  mine(agent: AgentKey): boolean
  setMine(agent: AgentKey, on: boolean): Promise<void>
  // The role it started in (its preset line); null: started before presets or by hand (a builder).
  role(agent: AgentKey): Role | null
  setRole(agent: AgentKey, role: Role): Promise<void>
  // A new agent in the pane: earlier settings go, the start choices stay.
  started(agent: AgentKey, model: string | null, delegate: boolean, effort?: string | null): Promise<void>
  forget(paneIds: readonly string[]): Promise<void>
  // agent.name is the new name.
  renamed(agent: AgentKey, oldName: string): Promise<void>
}

type Entry = { paneId: string; name: string; delegate: boolean; model?: string; effort?: string; avatar?: string; mine?: true; role?: Role }

export const MAX_AGENT_SETTINGS = 500
const AGENTS_FILE = "agents.json"

function isEntry(value: unknown): value is Entry {
  return (
    isRecord(value) &&
    typeof value.paneId === "string" &&
    typeof value.name === "string" &&
    typeof value.delegate === "boolean" &&
    (value.model === undefined || typeof value.model === "string") &&
    (value.effort === undefined || typeof value.effort === "string") &&
    (value.avatar === undefined || typeof value.avatar === "string") &&
    (value.mine === undefined || value.mine === true) &&
    (value.role === undefined || isRole(value.role))
  )
}

function parseEntries(raw: string | null): Entry[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? "")
    return Array.isArray(parsed) ? parsed.filter(isEntry).slice(-MAX_AGENT_SETTINGS) : []
  } catch {
    return []
  }
}

function sameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

function matches(entry: Entry, agent: AgentKey): boolean {
  return entry.paneId === agent.paneId && sameName(entry.name, agent.name)
}

function isEmpty(entry: Entry): boolean {
  return !entry.delegate && entry.model === undefined && entry.effort === undefined && entry.avatar === undefined && entry.mine === undefined && entry.role === undefined
}

export function createMemoryAgentSettings(persist: (text: string) => Promise<void> = async () => undefined, initial: Entry[] = []): AgentSettings {
  let entries = initial
  let queue: Promise<unknown> = Promise.resolve()
  const update = (change: (current: Entry[]) => Entry[]): Promise<void> => {
    const write = async (): Promise<void> => {
      const next = change(entries)
      await persist(JSON.stringify(next))
      entries = next
    }
    const next = queue.then(write)
    queue = next.catch(() => undefined)
    return next
  }
  const find = (agent: AgentKey): Entry | undefined => entries.find((entry) => matches(entry, agent))
  // A pane holds one entry; another agent in it starts clean. Newest last, so the cap drops the oldest.
  const patch = (agent: AgentKey, change: (entry: Entry) => Entry): Promise<void> =>
    update((current) => {
      const found = current.find((entry) => matches(entry, agent))
      const next = change(found ?? { paneId: agent.paneId, name: agent.name, delegate: false })
      const others = current.filter((entry) => entry.paneId !== agent.paneId)
      return isEmpty(next) ? others : [...others, next].slice(-MAX_AGENT_SETTINGS)
    })
  return {
    delegate: (agent) => find(agent)?.delegate ?? false,
    setDelegate: (agent, on) => patch(agent, (entry) => ({ ...entry, delegate: on })),
    model: (agent) => find(agent)?.model ?? null,
    setModel: (agent, model) =>
      patch(agent, (entry) => {
        const { model: _old, ...rest } = entry
        return model === null ? rest : { ...rest, model }
      }),
    effort: (agent) => find(agent)?.effort ?? null,
    setEffort: (agent, effort) =>
      patch(agent, (entry) => {
        const { effort: _old, ...rest } = entry
        return effort === null ? rest : { ...rest, effort }
      }),
    avatar(agent) {
      const avatar = find(agent)?.avatar
      return isAvatarChoice(avatar) ? avatar : null
    },
    setAvatar: (agent, avatar) =>
      patch(agent, (entry) => {
        const { avatar: _old, ...rest } = entry
        return avatar === null ? rest : { ...rest, avatar }
      }),
    mine: (agent) => find(agent)?.mine === true,
    setMine: (agent, on) =>
      patch(agent, (entry) => {
        const { mine: _old, ...rest } = entry
        return on ? { ...rest, mine: true } : rest
      }),
    role: (agent) => find(agent)?.role ?? null,
    setRole: (agent, role) => patch(agent, (entry) => ({ ...entry, role })),
    started: (agent, model, delegate, effort = null) =>
      patch(agent, () => ({ paneId: agent.paneId, name: agent.name, delegate, ...(model === null ? {} : { model }), ...(effort === null ? {} : { effort }) })),
    forget(paneIds) {
      return update((current) => current.filter((entry) => !paneIds.includes(entry.paneId)))
    },
    renamed(agent, oldName) {
      return update((current) => current.map((entry) => (matches(entry, { paneId: agent.paneId, name: oldName }) ? { ...entry, name: agent.name } : entry)))
    },
  }
}

export async function openAgentSettings(dir: string): Promise<AgentSettings> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, AGENTS_FILE)
  return createMemoryAgentSettings((text) => writeAtomically(file, text), parseEntries(await readOptional(file)))
}
