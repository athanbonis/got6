import path from "node:path"
import type { InstallRow, InstallSpec } from "../../shell/installTypes.js"

// Antigravity CLI's own installer, from https://antigravity.google/docs/getting-started?tab=cli.
export const AGY_LINK = "https://antigravity.google/docs/getting-started?tab=cli"

export function agyInstallCommand(platform: NodeJS.Platform): string {
  return platform === "win32" ? "irm https://antigravity.google/cli/install.ps1 | iex" : "curl -fsSL https://antigravity.google/cli/install.sh | bash"
}

function agyRow(platform: NodeJS.Platform): InstallRow | null {
  if (platform === "win32") return { command: agyInstallCommand(platform), shell: "powershell", needs: [] }
  if (platform === "darwin" || platform === "linux") return { command: agyInstallCommand(platform), shell: "bash", needs: ["curl", "bash"] }
  return null
}

// ~/.local/bin/agy, or %LOCALAPPDATA%\agy\bin\agy.exe.
export function agyFolders(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): string[] {
  if (platform === "win32") {
    const local = env.LOCALAPPDATA ?? env.LocalAppData
    return local && path.win32.isAbsolute(local) ? [path.win32.join(local, "agy", "bin")] : []
  }
  return home === "" ? [] : [path.posix.join(home, ".local", "bin")]
}

export const AGY_INSTALL: InstallSpec = {
  tool: "agy",
  label: "Antigravity CLI",
  link: AGY_LINK,
  // Run for real on Linux in a throwaway home: if ~/.local/bin is not on PATH it adds a PATH line to .bashrc, .bash_profile,
  // .profile, .zshrc, .zprofile and the fish config. Windows is not tried.
  edits: (platform) => (platform === "win32" ? "Its installer may change your user PATH." : "If ~/.local/bin is not on your PATH, its installer adds it to your shell startup files (.bashrc, .profile, .zshrc and others)."),
  row: agyRow,
  folders: agyFolders,
}
