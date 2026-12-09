// Kept so old settings keep working until `got6 setup` removes them.
// An older version wrapped the user's status line in this script; it now only runs that status line. Prints nothing of its own.
import { execFileSync, spawn } from "node:child_process"
import { existsSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

// The longest encoded previous status line the old setup wrote.
const MAX_PAYLOAD_LENGTH = 8192
const PREVIOUS_LIMIT_MS = 5000
const WATCH_POLL_MS = 200
const WATCH_MAX_MS = PREVIOUS_LIMIT_MS + 2000
// After its time is up the watcher keeps trying to end the child for at most this long, then gives up.
const WATCH_GIVE_UP_MS = 60_000
// taskkill alone can take seconds on a busy machine; a short timeout cut it off before it killed anything.
const TASKKILL_TIMEOUT_MS = 20_000
const GUARD_ENV = "GOT6_STATUSLINE"
const PREV_FLAG = "--got6-statusline-prev"
const WATCH_FLAG = "--got6-statusline-watch"
const DEFAULT_GIT_BASH = "C:\\Program Files\\Git\\bin\\bash.exe"
const isWindows = process.platform === "win32"
const SCRIPT = fileURLToPath(import.meta.url)

process.on("uncaughtException", () => {})
process.on("unhandledRejection", () => {})

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function killTree(pid) {
  try {
    if (isWindows) execFileSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: TASKKILL_TIMEOUT_MS })
    else process.kill(-pid, "SIGKILL")
  } catch {
    // Already gone.
  }
}

// Windows cannot catch a hard kill of this process, so a small watcher ends the child if we vanish first.
function watch(parentPid, childPid) {
  const started = Date.now()
  const timer = setInterval(() => {
    if (!alive(childPid)) process.exit(0)
    if (!alive(parentPid) || Date.now() - started > WATCH_MAX_MS) {
      killTree(childPid)
      // Exit only once the child is really gone, or after a last bounded stretch of retries.
      if (!alive(childPid) || Date.now() - started > WATCH_MAX_MS + WATCH_GIVE_UP_MS) process.exit(0)
    }
  }, WATCH_POLL_MS)
  timer.unref?.call(timer)
  setInterval(() => {}, WATCH_POLL_MS)
}

// The original status line travels inside the command an older setup wrote into the user's settings.
function previousCommand() {
  if (process.env[GUARD_ENV]) return null
  const at = process.argv.indexOf(PREV_FLAG)
  const token = at === -1 ? undefined : process.argv[at + 1]
  if (!token || !/^[A-Za-z0-9_-]+$/.test(token) || token.length > MAX_PAYLOAD_LENGTH) return null
  try {
    const original = JSON.parse(Buffer.from(token, "base64url").toString("utf8"))
    if (!isRecord(original) || typeof original.command !== "string") return null
    const command = original.command
    return command.trim() ? command : null
  } catch {
    return null
  }
}

function gitBash() {
  const configured = process.env.CLAUDE_CODE_GIT_BASH_PATH
  if (configured && path.isAbsolute(configured) && existsSync(configured)) return configured
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    // A relative entry would resolve against the session's folder.
    if (!dir || !path.isAbsolute(dir) || !existsSync(path.join(dir, "git.exe"))) continue
    for (const up of ["..", "../.."]) {
      const candidate = path.resolve(dir, up, "bin", "bash.exe")
      if (existsSync(candidate)) return candidate
    }
  }
  return existsSync(DEFAULT_GIT_BASH) ? DEFAULT_GIT_BASH : null
}

// As Claude Code does: Git Bash on Windows when installed, else PowerShell; elsewhere the user's shell.
function shellFor(command) {
  if (!isWindows) {
    const shell = process.env.SHELL && path.isAbsolute(process.env.SHELL) ? process.env.SHELL : "/bin/sh"
    return [shell, ["-c", command]]
  }
  const bash = gitBash()
  return bash ? [bash, ["-c", command]] : ["powershell.exe", ["-NoProfile", "-Command", command]]
}

let running = null
let watcher = null
// The last child started; the watcher is left running while it has not exited.
let started = null

function stopChild() {
  const child = running
  running = null
  if (child && child.exitCode === null && child.signalCode === null) killTree(child.pid)
}

function stopAll() {
  stopChild()
  // A kill that did not take leaves the watcher to keep trying after we exit.
  if (started && started.exitCode === null && started.signalCode === null && started.pid && alive(started.pid)) return
  try {
    watcher?.kill()
  } catch {
    // Already gone.
  }
}

process.on("exit", stopAll)
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => process.exit(1))

// The one place a shell runs: only the command the user configured, carried in our own settings entry. Never stdin or network data.
function startPrevious(command) {
  const [file, args] = shellFor(command)
  const child = spawn(file, args, {
    stdio: ["pipe", "inherit", "inherit"],
    env: { ...process.env, [GUARD_ENV]: "1" },
    windowsHide: true,
    // Its own process group, killed as a whole; on Windows also outside Node's job, so the watcher can still find its tree.
    detached: true,
  })
  running = child
  started = child
  child.stdin.on("error", () => {})
  const exited = new Promise((resolve) => {
    child.on("error", () => resolve(1))
    child.on("close", (code) => {
      if (running === child) running = null
      resolve(code ?? 1)
    })
  })
  const limit = setTimeout(stopChild, PREVIOUS_LIMIT_MS)
  exited.then(() => clearTimeout(limit))
  if (isWindows && child.pid) {
    // Detached, so it is not in the job that Node kills together with this process.
    watcher = spawn(process.execPath, [SCRIPT, WATCH_FLAG, String(process.pid), String(child.pid)], {
      stdio: "ignore",
      windowsHide: true,
      detached: true,
      cwd: path.dirname(SCRIPT),
    })
    watcher.on("error", () => {})
    watcher.unref()
  }
  return { child, exited }
}

// Streams stdin to the child as it arrives; with no child it is read and dropped.
function relayStdin(child) {
  return new Promise((resolve) => {
    process.stdin.on("data", (chunk) => {
      child?.stdin.write(chunk)
    })
    const finish = () => {
      child?.stdin.end()
      resolve()
    }
    process.stdin.on("end", finish)
    process.stdin.on("error", finish)
  })
}

async function main() {
  // Nested inside our own status line: run nothing, report nothing.
  if (process.env[GUARD_ENV]) process.exit(0)
  const command = previousCommand()
  const previous = command === null ? null : startPrevious(command)
  await relayStdin(previous?.child ?? null)
  const code = previous === null ? 0 : await previous.exited
  process.exit(code)
}

if (process.argv[2] === WATCH_FLAG) watch(Number(process.argv[3]), Number(process.argv[4]))
else main().catch(() => process.exit(0))
