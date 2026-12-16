import { isRecord } from "./guards.js"

// Installing a missing agent CLI from Setup. Only these three; the browser sends one of these ids and nothing else.
export const INSTALL_TOOLS = ["claude", "codex", "agy"] as const
export type InstallTool = (typeof INSTALL_TOOLS)[number]

export function isInstallTool(value: unknown): value is InstallTool {
  return INSTALL_TOOLS.some((tool) => tool === value)
}

// run: Got6 can run the command on a click. copy: the owner must run it (a missing helper program). link: no official command here.
export type InstallMode = "run" | "copy" | "link"

export interface InstallPlanView {
  tool: InstallTool
  mode: InstallMode
  // The exact command that runs on the click, or is to be copied; null with "link".
  command: string | null
  // Why it is not run by Got6, in one short line; null with "run".
  why: string | null
  link: string
  // What the vendor's installer may change outside its own folder, in words; null when nothing.
  edits: string | null
}

export type InstallPhase = "idle" | "running" | "done" | "failed" | "cancelled" | "interrupted"

export interface InstallState {
  tool: InstallTool | null
  phase: InstallPhase
  startedAt: number | null
  endedAt: number | null
  // Short real reason, with "failed" or "cancelled".
  reason: string | null
  // The end of the installer's output, for "Show output".
  output: string
}

export const IDLE_INSTALL: InstallState = Object.freeze({ tool: null, phase: "idle", startedAt: null, endedAt: null, reason: null, output: "" })

export interface InstallView {
  plans: InstallPlanView[]
  job: InstallState
}

export function parseInstallView(value: unknown): InstallView | null {
  if (!isRecord(value) || !Array.isArray(value.plans) || !isRecord(value.job)) return null
  return value as unknown as InstallView
}
