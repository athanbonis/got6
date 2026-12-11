import { execFile } from "node:child_process"
import { realpath } from "node:fs/promises"
import path from "node:path"
import { findProgram } from "../shell/programPath.js"

// A program managed by mise runs through a shim. Running a shim whose tool is not installed starts installing it,
// so Setup never runs it: it asks `mise which`, which only reads mise's own state.

export type MiseResult = { code: number; output: string }

export interface MiseDeps {
  // Where the file links to, or null.
  realpath: (file: string) => Promise<string | null>
  // Runs mise with these arguments; null when mise cannot be run. mise is the shim's target when it links to mise.
  run: (mise: string | null, args: string[]) => Promise<MiseResult | null>
}

function isMiseFile(file: string): boolean {
  return /^mise(\.exe)?$/i.test(path.basename(file.replace(/\\/g, "/")))
}

// Whether a file found on PATH is a mise shim: it sits in a mise shims folder, or links to mise itself.
export function isMiseShim(file: string, target: string | null): boolean {
  const parts = file.split(/[\\/]/).filter((part) => part !== "")
  if ((parts.at(-2) ?? "").toLowerCase() !== "shims") return false
  return parts.some((part) => /mise/i.test(part)) || (target !== null && isMiseFile(target))
}

// mise's answer for a tool it knows of but has not installed.
export function miseNotInstalled(result: MiseResult): boolean {
  return result.code !== 0 && /not installed|not a mise bin|no version is set|missing/i.test(result.output)
}

// True only when file is a mise shim and mise says its tool is not installed.
export async function shimNotInstalled(name: string, file: string, deps: MiseDeps): Promise<boolean> {
  const target = await deps.realpath(file).catch(() => null)
  if (!isMiseShim(file, target)) return false
  const mise = target !== null && isMiseFile(target) ? target : null
  const result = await deps.run(mise, ["which", name]).catch(() => null)
  return result !== null && miseNotInstalled(result)
}

const MISE_TIMEOUT_MS = 5000
// Belt and braces: `mise which` does not install, and these keep any mise from doing so.
const NO_INSTALL = { MISE_AUTO_INSTALL: "false", MISE_EXEC_AUTO_INSTALL: "false", MISE_NOT_FOUND_AUTO_INSTALL: "false" }

export function miseDeps(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): MiseDeps {
  return {
    realpath: (file) => realpath(file).catch(() => null),
    run: (mise, args) => {
      const found = mise === null ? findProgram("mise", env, platform) : { ok: true as const, launch: { file: mise, prefix: [] } }
      if (!found.ok) return Promise.resolve(null)
      return new Promise((resolve) => {
        execFile(found.launch.file, [...found.launch.prefix, ...args], { windowsHide: true, timeout: MISE_TIMEOUT_MS, env: { ...env, ...NO_INSTALL } }, (error, stdout, stderr) => {
          if (error !== null && error.code === "ENOENT") return resolve(null)
          const code = error ? (typeof error.code === "number" ? error.code : 1) : 0
          resolve({ code, output: `${stdout}\n${stderr}` })
        })
      })
    },
  }
}
