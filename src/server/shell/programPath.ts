import { accessSync, constants, readFileSync, statSync } from "node:fs"
import path from "node:path"

// The JS entry a Windows cmd-shim runs with node (npm, pnpm and corepack shims all have one), or null.
export function shimEntry(shimText: string, shimDir: string): string | null {
  const match = /"(%~dp0|%dp0%)\\?([^"%]*\.(?:c|m)?js)"/i.exec(shimText)
  if (!match) return null
  return path.win32.join(shimDir, match[2])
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

// A program on PATH. Only absolute PATH folders, so never one in the current folder.
// On Windows an npm-installed program is a .cmd shim, which needs a shell: run its script with this Node instead.
export function findProgram(name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform, execPath: string = process.execPath): FoundProgram {
  const folders = (env.PATH ?? env.Path ?? "").split(platform === "win32" ? ";" : ":").filter((folder) => folder !== "" && path.isAbsolute(folder))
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
      const entry = shimEntry(readFileSync(shim, "utf8"), folder)
      if (entry !== null && isRunnableFile(entry, platform)) return { ok: true, launch: { file: execPath, prefix: [entry] } }
      refused = true
    }
    if (isRunnableFile(path.join(folder, `${name}.bat`), platform)) refused = true
  }
  return { ok: false, reason: refused ? "refused" : "missing" }
}
