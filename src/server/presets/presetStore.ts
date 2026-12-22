import { readFile, mkdir } from "node:fs/promises"
import path from "node:path"
import { writeAtomically } from "../core/folders.js"
import { BUILT_IN_IDS, NO_PICK, allPresets, migrateRoleModels, parsePresets, presetFor, type BuiltInId, type Preset, type PresetPick, type PresetsState } from "../../shared/presets.js"
import { ROLES, type Role, type RoleModels } from "../../shared/roleModels.js"
import { adapterFor, modelOption, effortOption, startKinds } from "../engine/adapters.js"

// presets.json in the data folder: the owner's presets, edited built-ins, the Got6 preset and each project's own.
// No file means a first start with presets: the migration (shared/presets.ts migrateRoleModels) writes one from what was
// set before (each space's role choices, the lead's saved choice), and the old values stay where they were.

const FILE = "presets.json"
const MAX_BYTES = 256 * 1024

export interface PresetStore {
  state(): PresetsState
  all(): Preset[]
  // The preset an agent in this space follows; null: the Got6 preset (the lead).
  presetFor(spaceId: string | null): Preset
  change(edit: (state: PresetsState) => PresetsState): Promise<PresetsState>
}

// The built-ins' picks from the first installed kind that declares them; ids checked against that kind's lists.
export function builtInPicks(kinds: readonly string[] = startKinds()): Record<BuiltInId, Record<Role, PresetPick>> {
  const kind = kinds.find((one) => adapterFor(one)?.presetPicks !== undefined)
  const picks = kind === undefined ? undefined : adapterFor(kind)?.presetPicks
  return Object.fromEntries(
    BUILT_IN_IDS.map((id) => [
      id,
      Object.fromEntries(
        ROLES.map((role) => {
          const set = picks?.[id][role]
          if (kind === undefined || set === undefined) return [role, NO_PICK]
          const model = set.model === undefined ? null : (modelOption(kind, set.model)?.id ?? null)
          const effort = set.effort === undefined ? null : (effortOption(kind, set.effort)?.id ?? null)
          return [role, { kind, provider: null, model, effort }]
        }),
      ),
    ]),
  ) as Record<BuiltInId, Record<Role, PresetPick>>
}

export interface MigrationSource {
  spaces: () => readonly { id: string; label: string; roles: RoleModels }[]
  lead: () => PresetPick
}

export async function openPresetStore(dir: string, migrate: MigrationSource, builtIns: () => Record<BuiltInId, Record<Role, PresetPick>> = () => builtInPicks()): Promise<PresetStore> {
  const file = path.join(dir, FILE)
  let raw: string | null = null
  try {
    raw = await readFile(file, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
  }
  let value: PresetsState
  let queue: Promise<unknown> = Promise.resolve()
  const write = async (next: PresetsState): Promise<void> => {
    await mkdir(dir, { recursive: true })
    await writeAtomically(file, JSON.stringify(next, null, 2))
  }
  if (raw === null) {
    value = migrateRoleModels(parsePresets({}), migrate.spaces(), migrate.lead())
    await write(value)
  } else {
    let parsed: unknown = {}
    try {
      parsed = raw.length > MAX_BYTES ? {} : JSON.parse(raw)
    } catch {
      // Unreadable: built-ins only; the file is rewritten on the next change.
    }
    value = parsePresets(parsed)
  }
  return {
    state: () => value,
    all: () => allPresets(value, builtIns()),
    presetFor: (spaceId) => presetFor(value, builtIns(), spaceId),
    change(edit) {
      const done = queue.then(async () => {
        const next = edit(value)
        if (next === value) return value
        await write(next)
        // Only once written: a failed save changes nothing.
        value = next
        return next
      })
      queue = done.catch(() => undefined)
      return done
    },
  }
}
