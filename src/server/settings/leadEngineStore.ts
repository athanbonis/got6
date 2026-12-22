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
  // A file that exists but cannot be used as a choice: a start refuses (never a quiet automatic).
  unusable(): boolean
  set(choice: LeadEngineChoice | null): Promise<void>
  settled(): Promise<void>
}

export function openLeadEngineStore(dir: string, facts: () => Pick<LeadFacts, "kinds" | "providerKind" | "loginModel" | "effortOf">): LeadEngineStore {
  const file = path.join(dir, FILE)
  let value: LeadEngineChoice | null | "unusable" | undefined
  let queue: Promise<unknown> = Promise.resolve()
  const load = (): LeadEngineChoice | null | "unusable" => {
    if (value !== undefined) return value
    try {
      const raw = readFileSync(file, "utf8")
      value = raw.length > MAX_BYTES ? "unusable" : parseLeadEngine(raw, facts())
    } catch (error) {
      value = (error as NodeJS.ErrnoException).code === "ENOENT" ? null : "unusable"
    }
    return value
  }
  return {
    get: () => {
      const v = load()
      return v === "unusable" ? null : v
    },
    unusable: () => load() === "unusable",
    async set(choice) {
      const done = queue.then(async () => {
        if (choice === null) return rm(file, { force: true })
        await mkdir(dir, { recursive: true })
        await writeAtomically(file, JSON.stringify(choice))
      })
      // The value changes only once the write has worked: a failed save does not take effect.
      queue = done.catch(() => undefined)
      await done
      value = choice
    },
    settled: () => queue.then(() => undefined),
  }
}
