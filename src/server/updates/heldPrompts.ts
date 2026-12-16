import { randomUUID } from "node:crypto"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import type { EngineSnapshot, PromptResult } from "../engine/engine.js"
import type { RunFresh } from "../engine/freshGuard.js"
import { readOptional, writeAtomically } from "../core/folders.js"

// Prompts held while an update waits and runs. On disk, so they survive the restart; each is typed once:
// taken off the file before it is typed. Agent-neutral.

export interface HeldPrompt {
  id: string
  paneId: string
  name: string
  // The text exactly as it would have been typed.
  text: string
  // Absolute paths of attached pictures for an agent that takes them apart from the text.
  images?: string[]
  at: string
}

export interface HeldPrompts {
  list(): HeldPrompt[]
  count(): number
  add(prompt: Omit<HeldPrompt, "id">): Promise<HeldPrompt>
  // Takes it off before it is typed; false when it is not held any more.
  take(id: string): Promise<boolean>
  // A send that surely did not arrive: held again, first in line.
  putBack(prompt: HeldPrompt): Promise<void>
}

const FILE = "held-prompts.json"

function isHeldPrompt(value: unknown): value is HeldPrompt {
  return isRecord(value) && typeof value.id === "string" && typeof value.paneId === "string" && typeof value.name === "string" && typeof value.text === "string" && typeof value.at === "string" && (value.images === undefined || (Array.isArray(value.images) && value.images.every((file) => typeof file === "string")))
}

export function parseHeldPrompts(raw: string | null): HeldPrompt[] {
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]")
    return Array.isArray(parsed) ? parsed.filter(isHeldPrompt) : []
  } catch {
    return []
  }
}

export function createHeldPrompts(persist: (text: string) => Promise<void>, initial: HeldPrompt[] = []): HeldPrompts {
  let prompts = initial
  let queue: Promise<unknown> = Promise.resolve()
  // Each change is saved before it counts, one at a time.
  const change = <T>(next: (current: HeldPrompt[]) => { list: HeldPrompt[]; result: T }): Promise<T> => {
    const run = async (): Promise<T> => {
      const { list, result } = next(prompts)
      if (list !== prompts) {
        await persist(JSON.stringify(list))
        prompts = list
      }
      return result
    }
    const done = queue.then(run)
    queue = done.catch(() => undefined)
    return done
  }
  return {
    list: () => [...prompts],
    count: () => prompts.length,
    add: (prompt) =>
      change((current) => {
        const held = { id: randomUUID(), ...prompt }
        return { list: [...current, held], result: held }
      }),
    take: (id) => change((current) => (current.some((held) => held.id === id) ? { list: current.filter((held) => held.id !== id), result: true } : { list: current, result: false })),
    putBack: (prompt) => change((current) => ({ list: [prompt, ...current.filter((held) => held.id !== prompt.id)], result: undefined })),
  }
}

export async function openHeldPrompts(dir: string): Promise<HeldPrompts> {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, FILE)
  return createHeldPrompts((text) => writeAtomically(file, text), parseHeldPrompts(await readOptional(file)))
}

type SnapshotAgent = EngineSnapshot["agents"][number]

// Agents whose start was refused with a plain reason (their account or provider cannot be used now), in memory.
export type RefusedStarts = Map<string, { sessionId: string | null; at: number }>
const REFUSED_RETRY_MS = 60_000

export interface DeliverDeps {
  held: HeldPrompts
  run: RunFresh
  takesMessage: (agent: SnapshotAgent) => boolean
  // quiet: this agent's start was refused before, so the same reason is not written in its chat again.
  prompt: (paneId: string, text: string, images: readonly string[] | undefined, quiet: boolean) => Promise<PromptResult>
  refused: RefusedStarts
  now: () => number
  log: (line: string) => void
}

// Types the oldest held prompt whose agent can take it now, on a fresh snapshot under the shared guard. One per call.
export async function deliverOneHeld(deps: DeliverDeps): Promise<"sent" | "none" | "busy"> {
  if (deps.held.count() === 0) return "none"
  const outcome = await deps.run(async (fresh): Promise<"sent" | "none"> => {
    for (const held of deps.held.list()) {
      const agent = fresh.agents.find((candidate) => candidate.paneId === held.paneId)
      // Still the same agent, and free; else it waits for a later tick.
      if (agent === undefined || agent.name !== held.name || !deps.takesMessage(agent)) continue
      // Refused before: tried again after a minute, or at once on another session (a fresh one).
      const before = deps.refused.get(held.paneId)
      const sameSession = before !== undefined && before.sessionId === agent.sessionId
      if (sameSession && deps.now() - before.at < REFUSED_RETRY_MS) continue
      if (!(await deps.held.take(held.id))) continue
      const result = await deps.prompt(held.paneId, held.text, held.images, sameSession)
      if (result.ok || result.refused !== true) deps.refused.delete(held.paneId)
      if (result.ok) return "sent"
      // The run never started, so nothing was typed: held again.
      if (result.refused === true) {
        deps.refused.set(held.paneId, { sessionId: agent.sessionId, at: deps.now() })
        await deps.held.putBack(held)
        return "sent"
      }
      // Refused before typing: held again. Any other failure may have typed it, so it is never sent twice.
      if (result.error === "agent_blocked") await deps.held.putBack(held)
      else deps.log(`A held prompt for ${held.name} was not delivered: ${result.detail}`)
      return "sent"
    }
    return "none"
  })
  return outcome.ok ? outcome.value : "busy"
}
