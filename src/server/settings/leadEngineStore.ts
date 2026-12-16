import { readFileSync } from "node:fs"
import { mkdir, rm } from "node:fs/promises"
import path from "node:path"
import { writeAtomically } from "../core/folders.js"
import { parseLeadEngine, type LeadEngineChoice, type LeadFacts } from "./leadEngine.js"

// lead-engine.json in the data folder: the owner's choice for what runs the lead. Names only (a kind, a provider id, a model
// id), never a key. No file means automatic, so an install from before this setting runs the lead as it did.

const FILE = "lead-engine.json"
const MAX_BYTES = 4096

export interface LeadEngineStore {
  // null: automatic.
  get(): LeadEngineChoice | null
  set(choice: LeadEngineChoice | null): Promise<void>
  settled(): Promise<void>
}

export function openLeadEngineStore(dir: string, facts: () => Pick<LeadFacts, "kinds" | "providerKind" | "modelOk">): LeadEngineStore {
  const file = path.join(dir, FILE)
  let value: LeadEngineChoice | null | undefined
  let queue: Promise<unknown> = Promise.resolve()
  const load = (): LeadEngineChoice | null => {
    if (value !== undefined) return value
    let raw: string | null = null
    try {
      raw = readFileSync(file, "utf8")
      if (raw.length > MAX_BYTES) raw = null
    } catch {
      raw = null
    }
    value = parseLeadEngine(raw, facts())
    return value
  }
  return {
    get: load,
    async set(choice) {
      value = choice
      const done = queue.then(async () => {
        if (choice === null) return rm(file, { force: true })
        await mkdir(dir, { recursive: true })
        await writeAtomically(file, JSON.stringify(choice))
      })
      queue = done.catch(() => undefined)
      await done
    },
    settled: () => queue.then(() => undefined),
  }
}
