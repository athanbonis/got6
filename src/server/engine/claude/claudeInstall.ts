import path from "node:path"
import type { InstallRow, InstallSpec } from "../../install/installTypes.js"

// Claude Code's own installer, from https://code.claude.com/docs/en/setup (Native Install).
export const CLAUDE_LINK = "https://code.claude.com/docs/en/setup"

// The native installer's one-line command.
export function claudeInstallCommand(platform: NodeJS.Platform): string {
  return platform === "win32" ? "irm https://claude.ai/install.ps1 | iex" : "curl -fsSL https://claude.ai/install.sh | bash"
}

function claudeRow(platform: NodeJS.Platform): InstallRow | null {
  if (platform === "win32") return { command: claudeInstallCommand(platform), shell: "powershell", needs: [] }
  // Its script supports macOS and Linux (glibc and musl, x64 and arm64) and needs curl or wget, and bash.
  if (platform === "darwin" || platform === "linux") return { command: claudeInstallCommand(platform), shell: "bash", needs: ["curl", "bash"] }
  return null
}

// The launcher: ~/.local/bin/claude, or %USERPROFILE%\.local\bin\claude.exe.
export function claudeFolders(_env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): string[] {
  if (home === "") return []
  return [platform === "win32" ? path.win32.join(home, ".local", "bin") : path.posix.join(home, ".local", "bin")]
}

export const CLAUDE_INSTALL: InstallSpec = {
  tool: "claude",
  label: "Claude Code",
  link: CLAUDE_LINK,
  // Its script runs `claude install`, which sets up the launcher "and shell integration"; what it edits is not documented.
  edits: (platform) => (platform === "win32" ? "Its installer may change your user PATH." : "Its installer may add its folder to your shell startup file."),
  row: claudeRow,
  folders: claudeFolders,
}
