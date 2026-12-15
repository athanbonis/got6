import type { InstallTool } from "../../shared/install.js"

// How one vendor's installer runs on one OS: from the vendor's own docs, never built from anything a request sends.
export interface InstallRow {
  // The command as the vendor shows it. This is what the page shows and what runs.
  command: string
  // Which shell reads it: posix programs only (sh, bash) or Windows PowerShell.
  shell: "sh" | "bash" | "powershell"
  // The part handed to that shell, when it differs from command (Windows: the inside of a "powershell -c" line).
  script?: string
  // Added to the child's environment: only switches that turn prompts off.
  env?: Readonly<Record<string, string>>
  // Programs the command itself needs on PATH (curl, bash).
  needs: readonly string[]
}

export interface InstallSpec {
  tool: InstallTool
  label: string
  // The vendor's install page.
  link: string
  // What its installer may change outside its own folder; null when nothing is known.
  edits: (platform: NodeJS.Platform) => string | null
  // The vendor's row for this OS; null when it has no official command there.
  row: (platform: NodeJS.Platform) => InstallRow | null
  // Where the program lands, so it is found even when that folder is not on Got6's PATH. Absolute folders only.
  folders: (env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string) => string[]
}
