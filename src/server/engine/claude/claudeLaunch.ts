import type { HeadlessLaunch } from "../headless.js"
import { findProgram } from "../../shell/programPath.js"

// How Got6 starts claude, with no shell. On Windows the npm install is a claude.cmd shim that cannot start that way, so
// the program it names is run instead (bin/claude.exe, or an older cli.js with Got6's Node). When nothing runnable is
// found, the plain name: the start then fails with a note that says what is missing.
export function claudeLaunch(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): HeadlessLaunch {
  if (platform !== "win32") return { file: "claude", prefix: [] }
  const found = findProgram("claude", env, platform)
  return found.ok ? found.launch : { file: "claude", prefix: [] }
}

// The native installer's one-line command (https://code.claude.com/docs/en/setup).
export function claudeInstallCommand(platform: NodeJS.Platform): string {
  return platform === "win32" ? "irm https://claude.ai/install.ps1 | iex" : "curl -fsSL https://claude.ai/install.sh | bash"
}

// What to do when claude cannot be started.
export function claudeInstallHint(platform: NodeJS.Platform): string {
  return `Install Claude Code (${claudeInstallCommand(platform)}), then restart Got6.`
}
