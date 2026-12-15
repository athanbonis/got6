import { execFile } from "node:child_process"

// Runs a read-only program with an argument array (never a shell) and a short timeout. Its output, or null when it is
// missing, fails, times out or prints too much: callers treat null as "nothing there", never as an error.
export type ToolReader = (program: string, args: readonly string[]) => Promise<string | null>

const TOOL_TIMEOUT_MS = 3000
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024

export const readTool: ToolReader = (program, args) =>
  new Promise((resolve) => {
    try {
      execFile(program, [...args], { timeout: TOOL_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES, windowsHide: true, encoding: "utf8" }, (error, stdout) => resolve(error === null ? stdout : null))
    } catch {
      resolve(null)
    }
  })
