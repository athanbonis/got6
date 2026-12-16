import { readFile, realpath } from "node:fs/promises"
import path from "node:path"
import { findProgram, isRunnableFile, shimEntry, type Launch } from "../shell/programPath.js"

// Which file run_command starts, found without a shell and never in the working folder.

export interface ProgramEnv {
  env: NodeJS.ProcessEnv
  platform: NodeJS.Platform
  execPath: string
}

// calledAs: the path it was found at, before links were followed. It is the name the program sees for itself (argv[0]), which
// tools started through a link depend on (mise and busybox shims, a Python venv). The file that runs is always the real one.
export type Resolved = { ok: true; launch: Launch; file: string; prefix: string[]; calledAs: string } | { ok: false; message: string }

const BARE_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/
const NOT_FOUND = "Not found: the program is not on Got6's PATH (a program in the working folder is never run)."
const NPM_SHIM = "Refused: only a Windows .cmd or .bat that is an npm shim can run, and this one is not."

const real = (file: string): Promise<string | null> => realpath(file).catch(() => null)

// A Windows .cmd or .bat given as a path: only an npm shim, by its script (this Node runs it), never cmd.exe.
async function shimLaunch(file: string, io: ProgramEnv): Promise<Resolved> {
  const win = path.win32
  const text = await readFile(file, "utf8").catch(() => null)
  const entry = text === null ? null : shimEntry(text, win.dirname(file))
  if (entry === null || !isRunnableFile(entry, io.platform)) return { ok: false, message: NPM_SHIM }
  const script = await real(entry)
  const node = await real(io.execPath)
  if (script === null || node === null) return { ok: false, message: NPM_SHIM }
  return { ok: true, launch: { file: node, prefix: [script] }, file: node, prefix: [script], calledAs: io.execPath }
}

// A bare name is looked up on PATH as Got6 does for its own programs; an absolute path is used as given (its real path is
// shown). A relative path (./tool, sub/tool) is refused: it would start from the working folder.
export async function resolveProgram(program: string, io: ProgramEnv): Promise<Resolved> {
  const win = io.platform === "win32"
  const api = win ? path.win32 : path.posix
  if (/[\\/]/.test(program) || (win && program.includes(":"))) {
    if (!api.isAbsolute(program)) return { ok: false, message: "Refused: give a program name to look up on PATH, or its absolute path; a relative path would start from the working folder." }
    const file = await real(program)
    if (file === null || !isRunnableFile(file, io.platform)) return { ok: false, message: NOT_FOUND }
    if (win && /\.(cmd|bat)$/i.test(file)) return shimLaunch(file, io)
    return { ok: true, launch: { file, prefix: [] }, file, prefix: [], calledAs: program }
  }
  const name = win ? program.replace(/\.exe$/i, "") : program
  if (!BARE_NAME.test(name)) return { ok: false, message: "Refused: a program name is letters, digits and . _ + - only." }
  const found = findProgram(name, io.env, io.platform, io.execPath)
  if (!found.ok) return { ok: false, message: found.reason === "refused" ? NPM_SHIM : NOT_FOUND }
  const file = await real(found.launch.file)
  if (file === null) return { ok: false, message: NOT_FOUND }
  const prefix: string[] = []
  for (const entry of found.launch.prefix) {
    const script = await real(entry)
    if (script === null) return { ok: false, message: NOT_FOUND }
    prefix.push(script)
  }
  return { ok: true, launch: { file, prefix }, file, prefix, calledAs: found.launch.file }
}

export function sameProgram(a: Resolved, b: Resolved): boolean {
  return a.ok && b.ok && a.file === b.file && a.calledAs === b.calledAs && a.prefix.length === b.prefix.length && a.prefix.every((entry, at) => entry === b.prefix[at])
}
