import { execFile } from "node:child_process"

// Runs a read-only program with an argument array (never a shell) and a short timeout. Its output, or null when it is
// missing, fails, times out or prints too much: callers treat null as "nothing there", never as an error.
// `withoutEnv` leaves out our own environment variables starting with that text.
export type ToolReader = (program: string, args: readonly string[], withoutEnv?: string) => Promise<string | null>

const TOOL_TIMEOUT_MS = 3000
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024

const envWithout = (prefix: string | undefined): NodeJS.ProcessEnv =>
  prefix === undefined ? process.env : Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith(prefix)))

export const readTool: ToolReader = (program, args, withoutEnv) =>
  new Promise((resolve) => {
    try {
      execFile(program, [...args], { env: envWithout(withoutEnv), timeout: TOOL_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES, windowsHide: true, encoding: "utf8" }, (error, stdout) => resolve(error === null ? stdout : null))
    } catch {
      resolve(null)
    }
  })
