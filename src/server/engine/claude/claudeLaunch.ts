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

// What to do when claude cannot be started.
export function claudeInstallHint(platform: NodeJS.Platform): string {
  return `Install Claude Code (${claudeInstallCommand(platform)}), then check again in Setup.`
}
