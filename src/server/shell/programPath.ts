import { accessSync, constants, readFileSync, statSync } from "node:fs"
import path from "node:path"

// The JS entry a Windows cmd-shim runs with node (npm, pnpm and corepack shims all have one), or null.
export function shimEntry(shimText: string, shimDir: string): string | null {
  const match = /"(%~dp0|%dp0%)\\?([^"%]*\.(?:c|m)?js)"/i.exec(shimText)
  if (!match) return null
  return path.win32.join(shimDir, match[2])
}

// The program file a Windows cmd-shim runs directly when the package's bin is a native program (Claude Code's npm
// package: bin/claude.exe), or null. Only a file named name.exe, so never a node.exe a script shim also names.
export function shimProgram(shimText: string, shimDir: string, name: string): string | null {
  for (const match of shimText.matchAll(/"(?:%~dp0|%dp0%)\\?([^"%]*\.exe)"/gi)) {
    if (path.win32.basename(match[1]).toLowerCase() === `${name.toLowerCase()}.exe`) return path.win32.join(shimDir, match[1])
  }
  return null
}

// How to start a program without a shell: the file and the arguments before the program's own.
export interface Launch {
  file: string
  prefix: string[]
}

// "refused": only a Windows .cmd or .bat was found, and it is not an npm shim Got6 can run through its script.
export type FoundProgram = { ok: true; launch: Launch } | { ok: false; reason: "missing" | "refused" }

export function isRunnableFile(file: string, platform: NodeJS.Platform): boolean {
  try {
    if (!statSync(file).isFile()) return false
    if (platform !== "win32") accessSync(file, constants.X_OK)
    return true
  } catch {
    return false
  }
}

// A program on PATH, then in extra folders (where an installer puts it, not yet on this PATH). Only absolute folders, so never one in the current folder.
// On Windows an npm-installed program is a .cmd shim, which needs a shell: run its script with this Node instead, or
// the native program it names.
export function findProgram(name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform, execPath: string = process.execPath, extra: readonly string[] = []): FoundProgram {
  const onPath = (env.PATH ?? env.Path ?? "").split(platform === "win32" ? ";" : ":")
  const folders = [...onPath, ...extra].filter((folder) => folder !== "" && (platform === "win32" ? path.win32.isAbsolute(folder) : path.isAbsolute(folder)))
  let refused = false
  for (const folder of folders) {
    if (platform !== "win32") {
      const file = path.join(folder, name)
      if (isRunnableFile(file, platform)) return { ok: true, launch: { file, prefix: [] } }
      continue
    }
    const exe = path.join(folder, `${name}.exe`)
    if (isRunnableFile(exe, platform)) return { ok: true, launch: { file: exe, prefix: [] } }
    const shim = path.join(folder, `${name}.cmd`)
    if (isRunnableFile(shim, platform)) {
      const text = readFileSync(shim, "utf8")
      const entry = shimEntry(text, folder)
      if (entry !== null && isRunnableFile(entry, platform)) return { ok: true, launch: { file: execPath, prefix: [entry] } }
      const program = entry === null ? shimProgram(text, folder, name) : null
      if (program !== null && isRunnableFile(program, platform)) return { ok: true, launch: { file: program, prefix: [] } }
      refused = true
    }
    if (isRunnableFile(path.join(folder, `${name}.bat`), platform)) refused = true
  }
  return { ok: false, reason: refused ? "refused" : "missing" }
}
