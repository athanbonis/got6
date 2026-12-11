import { lstat, mkdir, readFile } from "node:fs/promises"
import path from "node:path"
import { isRecord } from "../../shared/guards.js"
import type { NewDoneEntry } from "../../shared/leadDone.js"
import type { EngineSnapshot, EngineSpace } from "../engine/engine.js"
import { writeAtomically } from "../core/folders.js"
import { isInsideFolders, realPathOf } from "../permissions/notesAccess.js"

// The lead's write_note: text files in a plain space folder's notes and docs folders, nothing else. Agent-neutral.
// Got6 checks every write here, so the lead needs no file-writing tool of its own: no path out, no links out, no hidden
// or instruction files, no git checkout, text only, size caps.

export const NOTE_FOLDERS: readonly string[] = ["notes", "docs"]
const NOTE_EXTENSIONS: readonly string[] = [".md", ".txt"]
export const MAX_NOTE_PATH = 200
// The folder, up to two subfolders and the file.
export const MAX_NOTE_DEPTH = 4
export const MAX_NOTE_TEXT = 20_000
export const MAX_NOTE_FILE = 256 * 1024
const MAX_SEGMENT = 80

export type NoteMode = "append" | "replace"

export interface NoteInput {
  // A space name or id; null for the Lead desk.
  space: string | null
  // As given, with forward slashes: docs/plan.md.
  file: string
  parts: string[]
  text: string
  mode: NoteMode
}

export type NoteCheck<T> = { ok: true; value: T } | { ok: false; error: string }

// Letters, digits, space, _ . ( ) -; starts with a letter or digit, so never hidden, "." or "..".
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9 _.()-]*$/
// Windows device names, with or without an extension.
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i
const PATH_HELP = "file: a path under notes/ or docs/, like docs/plan.md (.md or .txt)."

export function checkNotePath(file: unknown): NoteCheck<string[]> {
  if (typeof file !== "string" || file.length === 0 || file.length > MAX_NOTE_PATH) return { ok: false, error: PATH_HELP }
  const parts = file.split("/")
  if (parts.length < 2 || parts.length > MAX_NOTE_DEPTH) return { ok: false, error: `${PATH_HELP} At most ${MAX_NOTE_DEPTH - 2} subfolders.` }
  if (!NOTE_FOLDERS.includes(parts[0] ?? "")) return { ok: false, error: PATH_HELP }
  for (const part of parts) {
    if (part.length > MAX_SEGMENT || !SEGMENT.test(part) || part.endsWith(".") || part.endsWith(" ") || RESERVED.test(part)) {
      return { ok: false, error: `${PATH_HELP} Each part: letters, digits, spaces, _ . ( ) -.` }
    }
  }
  const name = (parts.at(-1) ?? "").toLowerCase()
  if (!NOTE_EXTENSIONS.some((extension) => name.endsWith(extension) && name.length > extension.length)) return { ok: false, error: PATH_HELP }
  return { ok: true, value: parts }
}

// Text only: no control characters but tab and line breaks.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/

export function checkNoteText(text: unknown): NoteCheck<string> {
  if (typeof text !== "string" || text.trim() === "") return { ok: false, error: "text: what to write." }
  if (text.length > MAX_NOTE_TEXT) return { ok: false, error: `text: at most ${MAX_NOTE_TEXT} characters per call.` }
  if (CONTROL.test(text)) return { ok: false, error: "text: plain text only." }
  return { ok: true, value: text }
}

export function checkNoteInput(args: unknown): NoteCheck<NoteInput> {
  const input = isRecord(args) ? args : {}
  const space = input.space === undefined || input.space === null || input.space === "" ? null : input.space
  if (space !== null && (typeof space !== "string" || space.length > 100)) return { ok: false, error: "space: a space's name from status; leave it out for the Lead desk." }
  const mode = input.mode === undefined ? "append" : input.mode
  if (mode !== "append" && mode !== "replace") return { ok: false, error: "mode: append or replace." }
  const parts = checkNotePath(input.file)
  if (!parts.ok) return parts
  const text = checkNoteText(input.text)
  if (!text.ok) return text
  return { ok: true, value: { space, file: parts.value.join("/"), parts: parts.value, text: text.value, mode } }
}

export interface NoteWritten {
  // The real path written.
  file: string
  bytes: number
  created: boolean
}

function code(error: unknown): unknown {
  return isRecord(error) ? error.code : undefined
}

// home: a plain space folder (the caller checks it is one). The file must land, links resolved, in home's notes or docs
// folder, and pass the notes rule (no hidden or instruction file, no git checkout, no dangling link).
export async function writeSpaceNote(home: string, input: Pick<NoteInput, "parts" | "text" | "mode">, platform: NodeJS.Platform = process.platform): Promise<NoteCheck<NoteWritten>> {
  const flavour = platform === "win32" ? path.win32 : path.posix
  const outside: NoteCheck<NoteWritten> = { ok: false, error: "That file is outside the space's notes and docs folders, or not allowed there." }
  const target = flavour.join(home, ...input.parts)
  if (!(await isInsideFolders(target, [home], platform))) return outside
  const realHome = await realPathOf(home, platform)
  const real = await realPathOf(target, platform)
  if (realHome === null || real === null) return outside
  const fold = (value: string): string => (platform === "win32" ? value.toLowerCase() : value)
  const relative = flavour.relative(fold(realHome), fold(real))
  const first = relative.split(flavour.sep)[0] ?? ""
  if (relative.startsWith("..") || flavour.isAbsolute(relative) || !NOTE_FOLDERS.includes(first) || relative.split(flavour.sep).length < 2) return outside
  let old = ""
  let created = true
  try {
    const stat = await lstat(real)
    if (!stat.isFile()) return outside
    if (stat.size > MAX_NOTE_FILE) return { ok: false, error: `That file is over ${MAX_NOTE_FILE / 1024} KB; start a new one.` }
    old = await readFile(real, "utf8")
    created = false
  } catch (error) {
    if (code(error) !== "ENOENT") return { ok: false, error: "Got6 could not read that file." }
  }
  if (old.includes("\0")) return { ok: false, error: "That file is not plain text." }
  const text = input.text.endsWith("\n") ? input.text : `${input.text}\n`
  const next = input.mode === "replace" || old === "" ? text : `${old}${old.endsWith("\n") ? "" : "\n"}${text}`
  const bytes = Buffer.byteLength(next, "utf8")
  if (bytes > MAX_NOTE_FILE) return { ok: false, error: `That would make the file over ${MAX_NOTE_FILE / 1024} KB; start a new one.` }
  try {
    await mkdir(flavour.dirname(real), { recursive: true })
    await writeAtomically(real, next)
  } catch {
    return { ok: false, error: "Got6 could not write that file." }
  }
  return { ok: true, value: { file: real, bytes, created } }
}

export interface LeadNoteDeps {
  // The Settings switch "Let the lead write its own notes without asking".
  on: () => boolean
  // The space's folder when it is a plain space folder (no repo); null otherwise.
  plainHome: (space: EngineSpace) => Promise<string | null>
  deskWorkspaceId: () => string | null
  // The Done feed; never throws.
  done?: (entry: NewDoneEntry) => Promise<void>
  platform?: NodeJS.Platform
}

function findNoteSpace(snapshot: EngineSnapshot, deskId: string | null, name: string | null): EngineSpace | null {
  if (name === null) return snapshot.spaces.find((space) => space.id === deskId) ?? null
  const wanted = name.trim().toLowerCase()
  return snapshot.spaces.find((space) => space.id === name.trim() || space.label.toLowerCase() === wanted) ?? null
}

export async function leadWriteNote(deps: LeadNoteDeps, input: NoteInput, snapshot: EngineSnapshot): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  if (!deps.on()) return { ok: false, error: "The owner turned off lead notes in Settings. Ask them, or put it on Decisions." }
  const space = findNoteSpace(snapshot, deps.deskWorkspaceId(), input.space)
  if (space === null) return { ok: false, error: input.space === null ? "The Lead desk has no folder yet." : `No space "${input.space}". Call status for the names.` }
  const home = await deps.plainHome(space)
  if (home === null) return { ok: false, error: `${space.label} is not a plain space folder (it is a repo or has no folder), so it has no notes folder for you. Ask an agent there, or put it on Decisions.` }
  const written = await writeSpaceNote(home, input, deps.platform)
  if (!written.ok) return written
  const verb = written.value.created ? "Created" : input.mode === "replace" ? "Replaced" : "Appended to"
  await deps.done?.({ tool: "write_note", targets: [{ kind: "space", id: space.id, name: space.label, workspaceId: space.id }], summary: `${verb} ${input.file}`, result: written.value.created ? "added" : "changed" })
  return { ok: true, text: `${verb} ${input.file} in ${space.label} (${written.value.bytes} bytes): ${written.value.file}` }
}
