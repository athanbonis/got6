import { spawn } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { hardenedArgs } from "../core/git.js"
import { findNodeTool, type Launch } from "../shell/programLaunch.js"
import { type UpdateProgram, type UpdateResult, type UpdateRunner } from "./update.js"

const STEP_TIMEOUT_MS = 15 * 60_000
const KEEP_BYTES = 64 * 1024

function launchFor(program: UpdateProgram): Launch {
  if (program === "git") return { file: program, prefix: [] }
  if (process.platform !== "win32" && program === "pnpm") return { file: program, prefix: [] }
  return findNodeTool(program, { platform: process.platform, env: process.env, execPath: process.execPath, exists: existsSync, readText: (file) => readFileSync(file, "utf8") })
}

// Runs with an argument array and no shell; keeps the last part of stdout and stderr together.
// git runs hardened like every other git call; a pull or fetch also pins what it may start on the network.
export function updateRunnerWith(timeoutMs: number): UpdateRunner {
  return async (program, args, cwd) => {
    if (program !== "git") return runStep(program, args, cwd, timeoutMs)
    const full = await hardenedArgs(cwd, args, args[0] === "pull" || args[0] === "fetch")
    if (full === null) return { code: 1, output: "Refused: the checkout's git config has a filter, credential helper or include Got6 can't run with." }
    return runStep(program, full, cwd, timeoutMs)
  }
}

export const runUpdateStep: UpdateRunner = updateRunnerWith(STEP_TIMEOUT_MS)

const runStep = (program: UpdateProgram, args: string[], cwd: string, timeoutMs: number): Promise<UpdateResult> =>
  new Promise((resolve) => {
    const launch = launchFor(program)
    if ("error" in launch) {
      resolve({ code: 1, output: launch.error })
      return
    }
    const child = spawn(launch.file, [...launch.prefix, ...args], {
      cwd,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    })
    let output = ""
    const keep = (chunk: Buffer): void => {
      output = (output + chunk.toString("utf8")).slice(-KEEP_BYTES)
    }
    child.stdout.on("data", keep)
    child.stderr.on("data", keep)
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.on("error", (error) => {
      clearTimeout(timer)
      resolve({ code: 1, output: `${output}\n${error.message}` })
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? 1, output })
    })
  })
