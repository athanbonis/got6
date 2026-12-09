// Runs git without a shell, read-only commands only, with a time and output cap.
import { spawn } from "node:child_process"
import { accessSync, constants, statSync } from "node:fs"
import os from "node:os"
import path from "node:path"

const isFile = (file, platform) => {
  try {
    if (!statSync(file).isFile()) return false
    if (platform !== "win32") accessSync(file, constants.X_OK)
    return true
  } catch {
    return false
  }
}

// git on PATH (on Windows only git.exe), or null.
export function findGit(env = process.env, platform = process.platform) {
  const name = platform === "win32" ? "git.exe" : "git"
  const folders = (env.PATH ?? env.Path ?? "").split(path.delimiter).filter((folder) => folder !== "" && path.isAbsolute(folder))
  for (const folder of folders) if (isFile(path.join(folder, name), platform)) return path.join(folder, name)
  return null
}

// The only subcommands we ever run.
const READ_ONLY = new Set(["rev-parse", "worktree", "merge-base", "diff", "ls-files", "log", "cat-file", "symbolic-ref"])

export const MAX_OUTPUT = 32 * 1024 * 1024

// Agents can write the repo's config: no setting there may start a program (fsmonitor, hooks, signature check).
export const SAFE_CONFIG = ["-c", "core.quotePath=false", "-c", "core.fsmonitor=false", "-c", `core.hooksPath=${os.devNull}`, "-c", "log.showSignature=false", "-c", "submodule.recurse=false"]

// { code, stdout (Buffer), timedOut, tooBig }. No optional locks, so git never touches the index.
export function runGit(git, cwd, args, options = {}) {
  if (!READ_ONLY.has(args[0]) || (args[0] === "worktree" && args[1] !== "list")) throw new Error(`not a read-only git command: ${args[0]}`)
  return repoFiltersOff(git, cwd, options.timeoutMs).then((off) => (off === null ? { code: 1, stdout: Buffer.alloc(0), timedOut: false, tooBig: false } : spawnGit(git, cwd, [...SAFE_CONFIG, ...off, ...args], options)))
}

// Filter drivers set anywhere but system or user config, from `git config -z --show-scope --get-regexp`.
export function repoFilterNames(configOutput) {
  const tokens = configOutput.split("\0")
  const names = new Set()
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    if (tokens[i] === "system" || tokens[i] === "global") continue
    const match = /^filter\.(.+)\.(clean|smudge|process|required)$/s.exec(tokens[i + 1].split("\n")[0])
    if (match) names.add(match[1])
  }
  return [...names]
}

// -c pairs that switch the named filters off, or null when a name can't be passed safely.
export function filterOffArgs(names) {
  if (names.some((name) => name.includes("=") || name.includes("\n"))) return null
  return names.flatMap((name) => ["-c", `filter.${name}.clean=`, "-c", `filter.${name}.smudge=`, "-c", `filter.${name}.process=`, "-c", `filter.${name}.required=false`])
}

// diff and ls-files run the repo's clean filters, so every call switches them off.
async function repoFiltersOff(git, cwd, timeoutMs) {
  const listed = await spawnGit(git, cwd, [...SAFE_CONFIG, "config", "-z", "--show-scope", "--get-regexp", "^filter\\."], { timeoutMs })
  const ok = listed.code === 0 && !listed.tooBig && !listed.timedOut
  return filterOffArgs(ok ? repoFilterNames(listed.stdout.toString("utf8")) : [])
}

function spawnGit(git, cwd, args, { timeoutMs = 15_000, input = null, maxBytes = MAX_OUTPUT } = {}) {
  return new Promise((resolve) => {
    const env = { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" }
    const child = spawn(git, args, { cwd, env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] })
    const chunks = []
    let size = 0
    let timedOut = false
    let tooBig = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
    }, timeoutMs)
    child.stdout.on("data", (chunk) => {
      size += chunk.length
      if (size > maxBytes) {
        tooBig = true
        child.kill()
        return
      }
      chunks.push(chunk)
    })
    child.on("error", () => undefined)
    child.on("close", (code) => {
      clearTimeout(timer)
      resolve({ code: typeof code === "number" ? code : 1, stdout: Buffer.concat(chunks), timedOut, tooBig })
    })
    child.stdin.on("error", () => undefined)
    child.stdin.end(input ?? "")
  })
}

// stdout as text when git answered 0, else null.
export async function gitText(git, cwd, args, options) {
  const result = await runGit(git, cwd, args, options)
  return result.code === 0 && !result.tooBig && !result.timedOut ? result.stdout.toString("utf8") : null
}
