import os from "node:os"
import type { HeadlessLaunch } from "../headless.js"
import { findProgram } from "../../shell/programPath.js"
import { claudeFolders, claudeInstallCommand } from "./claudeInstall.js"

export { claudeInstallCommand }

// How Got6 starts claude, with no shell, by the file it finds: on PATH, else in the folder its installer uses
// (~/.local/bin), so a fresh install works without a restart. On Windows the npm install is a claude.cmd shim that
// cannot start that way, so the program it names is run instead (bin/claude.exe, or an older cli.js with Got6's Node).
// When nothing runnable is found, the plain name: the start then fails with a note that says what is missing.
export function claudeLaunch(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home: string = os.homedir()): HeadlessLaunch {
  // On PATH the plain name still starts it (the system finds it); only a file in the installer's folder is named in full.
  if (platform !== "win32" && findProgram("claude", env, platform).ok) return { file: "claude", prefix: [] }
  const found = findProgram("claude", env, platform, process.execPath, claudeFolders(env, platform, home))
  return found.ok ? found.launch : { file: "claude", prefix: [] }
}

// Whether claude can be started here: the same places and rules as claudeLaunch, so a program it could not start is not
// counted. Runs nothing; a few file checks.
export function claudeFound(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home: string = os.homedir()): boolean {
  return findProgram("claude", env, platform, process.execPath, claudeFolders(env, platform, home)).ok
}

// A found claude is remembered for a while (state is read often); a missing one is looked for every time, so an install
// while Got6 runs shows up at once.
const FIND_AGAIN_MS = 30_000
let seenAt: number | null = null

export function claudeAvailable(now: number = Date.now()): boolean {
  if (seenAt !== null && now - seenAt <= FIND_AGAIN_MS) return true
  const found = claudeFound()
  seenAt = found ? now : null
  return found
}

// For tests: forget what was found.
export function forgetClaudeFound(): void {
  seenAt = null
}

// What to do when claude cannot be started.
export function claudeInstallHint(platform: NodeJS.Platform): string {
  return `Install Claude Code (${claudeInstallCommand(platform)}), then check again in Setup.`
}
