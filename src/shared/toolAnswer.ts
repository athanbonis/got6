import type { ToolState } from "./firstRun.js"

// One program's check as Setup words it: the state, a plain line, and what to do next.
export interface ToolAnswer {
  state: ToolState
  text: string
  fix: string | null
  command: string | null
  link: string | null
}

// "refused": only a Windows .cmd or .bat was found, and Got6 cannot start it without a shell.
export type Runnable = "found" | "missing" | "refused"
