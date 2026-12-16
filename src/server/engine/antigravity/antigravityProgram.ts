import os from "node:os"
import path from "node:path"
import { setupCheck, type SetupCheck } from "../../../shared/firstRun.js"
import { findProgram, isRunnableFile, type Launch } from "../../shell/programPath.js"
import { AGY_LINK, agyInstallCommand } from "./antigravityInstall.js"

// Where Google Antigravity CLI (`agy`, beta in Got6) lives. It comes from a script installer, not npm:
// https://antigravity.google/docs/getting-started?tab=cli puts it in ~/.local/bin (macOS, Linux) or
// C:\Users\<user>\AppData\Local\agy\bin (Windows). The installer adds that to PATH, but only for new shells.

export const AGY = "agy"

export function agyDefaultFile(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): string | null {
  if (platform === "win32") {
    const local = env.LOCALAPPDATA ?? env.LocalAppData
    return local && path.win32.isAbsolute(local) ? path.win32.join(local, "agy", "bin", "agy.exe") : null
  }
  return home !== "" ? path.posix.join(home, ".local", "bin", "agy") : null
}

// agy on PATH first, then its default install folder; null when neither has it. Runs nothing.
export function findAgy(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string, runnable: (file: string) => boolean = (file) => isRunnableFile(file, platform)): Launch | null {
  const found = findProgram(AGY, env, platform)
  if (found.ok) return found.launch
  const fallback = agyDefaultFile(env, platform, home)
  return fallback !== null && runnable(fallback) ? { file: fallback, prefix: [] } : null
}

// A found agy is remembered for a while; a missing one is looked for every time, so an install while Got6 runs shows up at once.
const FIND_AGAIN_MS = 30_000
let cached: { at: number; launch: Launch } | null = null

export function agyLaunch(now: number = Date.now()): Launch | null {
  if (cached !== null && now - cached.at <= FIND_AGAIN_MS) return cached.launch
  const launch = findAgy(process.env, process.platform, os.homedir())
  cached = launch === null ? null : { at: now, launch }
  return launch
}

// https://antigravity.google/docs/install?tab=cli: sign-in is OAuth kept in the OS keyring, which Got6 never reads.
// Only these variables show another way in: AGY_ADC_AUTH=true, or GEMINI_API_KEY (used only with modelProvider "gemini").
export function agyEnvAuth(env: NodeJS.ProcessEnv): boolean {
  return env.AGY_ADC_AUTH === "true" || (env.GEMINI_API_KEY ?? "") !== ""
}

// The setup check's line. agy is optional, so a missing one is not a failure.
export function describeAgy(found: boolean, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): SetupCheck {
  if (!found) return setupCheck("agy", "missing", "agy not found. Optional: Antigravity agents (beta).", { fix: "To use them, install Antigravity CLI, then open a new terminal.", command: agyInstallCommand(platform), link: AGY_LINK })
  if (agyEnvAuth(env)) return setupCheck("agy", "ready", "agy found; it signs in from its environment.")
  return setupCheck("agy", "ready", "agy found. Its sign-in can't be checked.", { fix: "Run agy once in a terminal to sign in.", command: AGY })
}
