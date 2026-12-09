import { execFile } from "node:child_process"

// missing: gh is not installed or not on PATH.
export type GhResult = { code: number; stdout: string; stderr: string; missing: boolean }
// Runs gh with an argument array; never through a shell.
export type GhRunner = (args: string[]) => Promise<GhResult>

const GH_TIMEOUT_MS = 15_000
const MAX_OUTPUT_BYTES = 1024 * 1024

export const runGh: GhRunner = (args) =>
  new Promise((resolve) => {
    execFile(
      "gh",
      args,
      { windowsHide: true, timeout: GH_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES, env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1" } },
      (error, stdout, stderr) => {
        const missing = error !== null && error.code === "ENOENT"
        const code = error ? (typeof error.code === "number" ? error.code : 1) : 0
        resolve({ code, stdout, stderr: stderr || (error ? error.message : ""), missing })
      },
    )
  })
