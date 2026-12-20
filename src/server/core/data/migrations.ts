import { readFile } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../../shared/guards.js"
import { writeAtomically } from "../folders.js"
import { STATE_FILES } from "./stateFiles.js"
import { stateText } from "./stateJson.js"

// One step per data version: step N moves a data folder from N-1 to N. A step changes files only through `touch`, which
// is told before each file is changed so a failed run can put it back from the backup.
export interface MigrationContext {
  dir: string
  touch(name: string): void
}
export interface Migration {
  to: number
  run(context: MigrationContext): Promise<void>
}

// 0 -> 1: every object state file gets its `version`. Bare lists, maps and lines are versioned in data-version.json.
async function stampVersions({ dir, touch }: MigrationContext): Promise<void> {
  for (const info of STATE_FILES) {
    if (info.where !== "field") continue
    const file = path.join(dir, info.name)
    const text = await readFile(file, "utf8").catch(() => null)
    if (text === null) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      continue
    }
    if (!isRecord(parsed) || typeof (parsed as Record<string, unknown>).version === "number") continue
    const next = stateText(info, text, text)
    if (next === text) continue
    touch(info.name)
    await writeAtomically(file, next)
  }
}

export const MIGRATIONS: readonly Migration[] = [{ to: 1, run: stampVersions }]
