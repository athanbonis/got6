import { setupCheck, type SetupCheck } from "../../shared/firstRun.js"
import type { ToolReader } from "../core/readTool.js"
import { installHelp, type LinuxFamily } from "./installCommands.js"

// Setup's checks for the optional tools "Your projects" reads from. They ask the same read-only things the import
// asks, plus the version, and never start anything.

// note: the import's own line for an Orca that is installed but gave no answer.
export type OrcaState = { state: "ready" } | { state: "missing" } | { state: "no-answer"; note: string }

export interface SourceCheckDeps {
  find: (name: string) => Promise<string | null>
  read: ToolReader
  shimNotInstalled?: (name: string, file: string) => Promise<boolean>
  // The Orca import's own proof and first question (main.ts passes it in).
  orca: () => Promise<OrcaState>
}

// list answers only while the tool runs; version answers whenever it can run at all.
const TOOLS = {
  herdr: { list: ["workspace", "list"], version: ["--version"] },
  tmux: { list: ["list-panes", "-a"], version: ["-V"] },
} as const

const WHY = "Optional: Setup can bring in its projects."

function missing(id: "herdr" | "tmux" | "orca", platform: NodeJS.Platform, linux: LinuxFamily | null): SetupCheck {
  const name = id === "orca" ? "Orca" : id
  return setupCheck(id, "missing", `${name} not found. ${WHY}`, installHelp(id, platform, linux))
}

export async function checkTerminalTool(id: "herdr" | "tmux", deps: SourceCheckDeps, platform: NodeJS.Platform, linux: LinuxFamily | null): Promise<SetupCheck> {
  const file = await deps.find(id)
  if (file === null) return missing(id, platform, linux)
  // Running a mise shim with no tool behind it would start an install.
  if (deps.shimNotInstalled && (await deps.shimNotInstalled(id, file).catch(() => false))) {
    return setupCheck(id, "missing", `${id} is on PATH (mise) but not installed. ${WHY}`, { fix: "Install it with mise, then open a new terminal.", command: "mise install" })
  }
  if ((await deps.read(id, TOOLS[id].list)) !== null) return setupCheck(id, "ready", `${id} is running.`)
  if ((await deps.read(id, TOOLS[id].version)) !== null) return setupCheck(id, "ready", `${id} is installed. It is not running now.`)
  return setupCheck(id, "failed", `${id} is installed but did not run.`, { fix: "Try it in a terminal.", command: `${id} ${TOOLS[id].version[0]}` })
}

export async function checkOrca(deps: SourceCheckDeps, platform: NodeJS.Platform, linux: LinuxFamily | null): Promise<SetupCheck> {
  if (platform !== "linux" && platform !== "darwin") return setupCheck("orca", "missing", "Got6 can't read Orca on this system. Optional.")
  const answer = await deps.orca()
  if (answer.state === "ready") return setupCheck("orca", "ready", "Orca is running.")
  if (answer.state === "missing") return missing("orca", platform, linux)
  return setupCheck("orca", "no-answer", answer.note)
}
