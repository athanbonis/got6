import path from "node:path"
import type { InstallRow, InstallSpec } from "../../shell/installTypes.js"

// Codex's own installer, from https://github.com/openai/codex (README, "Install").
export const CODEX_LINK = "https://github.com/openai/codex#readme"

const SCRIPT_URL = "https://chatgpt.com/codex/install.sh"
const PS_URL = "https://chatgpt.com/codex/install.ps1"

// CODEX_NON_INTERACTIVE=1 turns off its questions ("Start Codex now?"). It is part of the command shown and run, set
// where the script reads it: on the shell that runs it, not only on curl.
const POWERSHELL_SCRIPT = `$env:CODEX_NON_INTERACTIVE='1'; irm ${PS_URL} | iex`

export function codexInstallCommand(platform: NodeJS.Platform): string {
  return platform === "win32" ? `powershell -ExecutionPolicy ByPass -c "${POWERSHELL_SCRIPT}"` : `curl -fsSL ${SCRIPT_URL} | CODEX_NON_INTERACTIVE=1 sh`
}

function codexRow(platform: NodeJS.Platform): InstallRow | null {
  if (platform === "win32") return { command: codexInstallCommand(platform), shell: "powershell", script: POWERSHELL_SCRIPT, needs: [] }
  if (platform === "darwin" || platform === "linux") return { command: codexInstallCommand(platform), shell: "sh", needs: ["curl", "sh"] }
  return null
}

// ~/.local/bin/codex, or %LOCALAPPDATA%\Programs\OpenAI\Codex\bin (its scripts' defaults).
export function codexFolders(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): string[] {
  if (platform === "win32") {
    const local = env.LOCALAPPDATA ?? env.LocalAppData
    return local && path.win32.isAbsolute(local) ? [path.win32.join(local, "Programs", "OpenAI", "Codex", "bin")] : []
  }
  return home === "" ? [] : [path.posix.join(home, ".local", "bin")]
}

export const CODEX_INSTALL: InstallSpec = {
  tool: "codex",
  label: "Codex",
  link: CODEX_LINK,
  edits: (platform) => (platform === "win32" ? "Its installer adds its folder to your user PATH." : "If ~/.local/bin is not on your PATH, its installer adds it to your shell startup file."),
  row: codexRow,
  folders: codexFolders,
}
