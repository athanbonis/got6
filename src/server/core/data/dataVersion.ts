import { cp, mkdir, readdir, readFile, rm } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../../shared/guards.js"
import { writeAtomically } from "../folders.js"
import { MIGRATIONS, type Migration } from "./migrations.js"
import { cleanStrays } from "./strayFiles.js"
import { DATA_VERSION, DATA_VERSION_FILE, STATE_FILES, STATE_FOLDERS } from "./stateFiles.js"

// The start-up check of the data folder: one `dataVersion` in data-version.json, and the steps that bring older data up to it.
// Before any step the folder is copied to backups/ (the last BACKUPS_KEPT stay). A step that fails puts back every file it
// touched and the server does not start: it never runs on empty data in place of data it could not read.

export const BACKUPS_KEPT = 3
export const BACKUP_FOLDER = "backups"

export type DataCheck =
  | { status: "fresh" }
  | { status: "current"; strays: string[] }
  | { status: "newer"; found: number; strays: string[] }
  | { status: "upgraded"; from: number; backup: string; strays: string[] }
  | { status: "too-old"; message: string }
  | { status: "failed"; message: string }

export interface DataCheckOptions {
  now?: () => number
  // For tests: other steps than the real ones.
  migrations?: readonly Migration[]
  version?: number
  appVersion?: string
}

// A folder with none of the state files or folders has nothing to lose.
function hasState(names: readonly string[]): boolean {
  const state = new Set<string>([...STATE_FILES.map((file) => file.name), ...STATE_FOLDERS])
  return names.some((name) => state.has(name))
}

// 0.11 and 0.12 wrote the same files, so 0.12 added no marker of its own. What marks older data: people.json (the lead's
// notes before lead-desk.json) with neither lead-desk.json nor first-run.json, which every later version writes at its first start.
export function isOlderThanSupported(names: readonly string[]): boolean {
  const has = new Set(names)
  return has.has("people.json") && !has.has("lead-desk.json") && !has.has("first-run.json")
}

export function tooOldMessage(dir: string): string {
  return [
    `The data folder ${dir} looks older than Got6 0.12, and this Got6 can't upgrade it.`,
    "Nothing was changed or removed.",
    `To start fresh: move that folder aside (for example rename it to ${path.basename(dir)}-old) and start Got6 again.`,
    "To keep what is in it: don't start Got6 here yet and ask for help.",
  ].join("\n")
}

export function failedMessage(dir: string, reason: string, backup: string | null): string {
  return [
    `Got6 could not upgrade the data folder ${dir}: ${reason}`,
    "Your files were put back as they were, and Got6 did not start.",
    backup === null ? "" : `A copy from before the upgrade is in ${backup}.`,
    "Nothing was emptied. Ask for help, or start the Got6 version you had before.",
  ]
    .filter((line) => line !== "")
    .join("\n")
}

async function readStored(file: string): Promise<{ dataVersion: number } | "broken" | null> {
  let text: string
  try {
    text = await readFile(file, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    return "broken"
  }
  try {
    const parsed: unknown = JSON.parse(text)
    return isRecord(parsed) && Number.isInteger(parsed.dataVersion) && (parsed.dataVersion as number) >= 0 ? { dataVersion: parsed.dataVersion as number } : "broken"
  } catch {
    return "broken"
  }
}

function stamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:.]/g, "").replace("T", "-").slice(0, 15)
}

async function backUp(dir: string, from: number, now: number): Promise<string> {
  const root = path.join(dir, BACKUP_FOLDER)
  await mkdir(root, { recursive: true })
  const target = path.join(root, `${stamp(now)}-from-${from}`)
  // Entry by entry: a copy of the whole folder would run into the backups folder inside it.
  const skip = new Set([BACKUP_FOLDER, "voice-models", "server.json"])
  await mkdir(target, { recursive: true })
  for (const name of await readdir(dir)) if (!skip.has(name) && !name.endsWith(".tmp")) await cp(path.join(dir, name), path.join(target, name), { recursive: true })
  const kept = (await readdir(root)).sort()
  for (const old of kept.slice(0, Math.max(0, kept.length - BACKUPS_KEPT))) await rm(path.join(root, old), { recursive: true, force: true })
  return target
}

async function writeVersionFile(dir: string, version: number, now: number, appVersion: string | undefined): Promise<void> {
  const present = new Set(await readdir(dir).catch(() => []))
  const files: Record<string, number> = {}
  for (const info of STATE_FILES) if (info.where === "manifest" && present.has(info.name)) files[info.name] = info.version
  for (const name of STATE_FOLDERS) if (present.has(name)) files[`${name}/`] = 1
  const body = { dataVersion: version, ...(appVersion === undefined ? {} : { appVersion }), updatedAt: new Date(now).toISOString(), files }
  await writeAtomically(path.join(dir, DATA_VERSION_FILE), `${JSON.stringify(body, null, 2)}\n`)
}

async function restore(backup: string, dir: string, touched: Iterable<string>): Promise<void> {
  for (const name of touched) await cp(path.join(backup, name), path.join(dir, name), { force: true }).catch(() => undefined)
}

export async function checkDataFolder(dir: string, options: DataCheckOptions = {}): Promise<DataCheck> {
  const now = options.now ?? Date.now
  const target = options.version ?? DATA_VERSION
  const steps = [...(options.migrations ?? MIGRATIONS)].sort((a, b) => a.to - b.to)
  let names: string[]
  try {
    await mkdir(dir, { recursive: true })
    names = await readdir(dir)
  } catch (error) {
    return { status: "failed", message: failedMessage(dir, `the folder can't be read (${(error as Error).message})`, null) }
  }
  const stored = await readStored(path.join(dir, DATA_VERSION_FILE))
  if (stored === "broken") return { status: "failed", message: failedMessage(dir, `${DATA_VERSION_FILE} can't be read`, null) }
  if (stored === null && !hasState(names)) {
    try {
      await writeVersionFile(dir, target, now(), options.appVersion)
    } catch (error) {
      return { status: "failed", message: failedMessage(dir, (error as Error).message, null) }
    }
    return { status: "fresh" }
  }
  if (stored !== null && stored.dataVersion === target) return { status: "current", strays: await cleanStrays(dir, now()) }
  if (stored !== null && stored.dataVersion > target) return { status: "newer", found: stored.dataVersion, strays: await cleanStrays(dir, now()) }
  if (stored === null && isOlderThanSupported(names)) return { status: "too-old", message: tooOldMessage(dir) }
  const from = stored?.dataVersion ?? 0
  let backup: string | null = null
  const touched = new Set<string>()
  try {
    backup = await backUp(dir, from, now())
    for (const step of steps) {
      if (step.to <= from || step.to > target) continue
      await step.run({ dir, touch: (name) => touched.add(name) })
    }
    await writeVersionFile(dir, target, now(), options.appVersion)
  } catch (error) {
    if (backup !== null) await restore(backup, dir, touched)
    return { status: "failed", message: failedMessage(dir, (error as Error).message, backup) }
  }
  return { status: "upgraded", from, backup, strays: await cleanStrays(dir, now()) }
}

export function dataCheckLines(check: DataCheck): string[] {
  switch (check.status) {
    case "upgraded":
      return [`Data folder upgraded (a copy from before is in ${check.backup}).`]
    case "newer":
      return [`The data folder was last used by a newer Got6 (data version ${check.found}). It is read as it is; unknown fields are kept.`]
    default:
      return []
  }
}
