import { spawn } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { isRecord } from "../../shared/guards.js"
import type { PageFacts } from "../../shared/visualRules.js"
import { outcomeOf, type CheckOutcome } from "../../shared/visualRules.js"
import { KIT_CSS_PATH, readKitCss } from "../kit/kitAssets.js"
import { COLLECT_SCRIPT } from "./visualCollector.js"

// Thin driver: finds Chromium, Chrome or Edge (PATH, then usual install places), opens the page over DevTools (Node's WebSocket, no packages), reports facts.
// Network is off: only the shared kit CSS is answered. The browser is always killed and its profile folder removed.

export const CHECK_TIMEOUT_MS = 30_000
// The browser's start has its own wait: a cold first start can take far longer than a check (26 s seen on CI's Chromium,
// 0.2 s after), and counting it in the check made the first check of a run "not checked".
export const START_TIMEOUT_MS = 60_000
const SETTLE_MS = 700
const VIEWS = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "phone", width: 390, height: 844 },
] as const

const UNIX_NAMES = ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable"]
const WIN_NAMES = ["chrome.exe", "msedge.exe"]
// Chrome and Edge are rarely on PATH on Windows or macOS, so their usual install places are looked at after PATH.
const WIN_PLACES = ["Google\\Chrome\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe", "Chromium\\Application\\chrome.exe"]
const MAC_APPS = ["Google Chrome.app/Contents/MacOS/Google Chrome", "Chromium.app/Contents/MacOS/Chromium", "Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]

// Windows env names are case-insensitive (PATH or Path); a copied env object is not.
function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = Object.keys(env).find((k) => k.toUpperCase() === name)
  return key === undefined ? undefined : env[key]
}

// Every place a browser may be, in order: PATH first, then the usual install places. Pure.
export function browserCandidates(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  const win = platform === "win32"
  const p = win ? path.win32 : path.posix
  const dirs = (envValue(env, "PATH") ?? "").split(win ? ";" : ":").map((d) => d.trim().replace(/^"(.*)"$/, "$1")).filter((d) => d !== "")
  const out = dirs.flatMap((dir) => (win ? WIN_NAMES : UNIX_NAMES).map((name) => p.join(dir, name)))
  if (win) {
    const bases = ["LOCALAPPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)"].map((n) => envValue(env, n)).filter((b): b is string => b !== undefined && b !== "")
    out.push(...bases.flatMap((base) => WIN_PLACES.map((place) => p.join(base, place))))
  } else if (platform === "darwin") {
    const home = envValue(env, "HOME")
    const roots = ["/Applications", ...(home ? [p.join(home, "Applications")] : [])]
    out.push(...roots.flatMap((root) => MAC_APPS.map((app) => p.join(root, app))))
  }
  return out
}

// The page's /kit/kit.css: file:///kit/kit.css, or file:///C:/kit/kit.css for a page on a Windows drive.
export function isKitCssUrl(url: string): boolean {
  if (!url.startsWith("file://")) return false
  const at = new URL(url).pathname
  return at === KIT_CSS_PATH || new RegExp(`^/[A-Za-z]:${KIT_CSS_PATH.replace(/\./g, "\\.")}$`).test(at)
}

export function findChromium(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, exists: (file: string) => boolean = existsSync): string | null {
  return browserCandidates(env, platform).find((file) => exists(file)) ?? null
}

type Pending = { res: (value: unknown) => void; rej: (error: Error) => void }
type Handler = (method: string, params: unknown, sessionId: string | undefined) => void

function connect(url: string, onEvent: Handler) {
  const ws = new WebSocket(url)
  let id = 0
  const pending = new Map<number, Pending>()
  ws.onmessage = (event) => {
    const message: unknown = JSON.parse(String(event.data))
    if (!isRecord(message)) return
    if (typeof message.id === "number") {
      const entry = pending.get(message.id)
      if (entry === undefined) return
      pending.delete(message.id)
      if (isRecord(message.error)) entry.rej(new Error(String(message.error.message)))
      else entry.res(message.result)
    } else if (typeof message.method === "string") onEvent(message.method, message.params, typeof message.sessionId === "string" ? message.sessionId : undefined)
  }
  const open = new Promise<void>((res, rej) => {
    ws.onopen = () => res()
    ws.onerror = () => rej(new Error("no connection"))
  })
  const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<unknown> =>
    new Promise((res, rej) => {
      const n = ++id
      pending.set(n, { res, rej })
      ws.send(JSON.stringify({ id: n, method, params, ...(sessionId === undefined ? {} : { sessionId }) }))
    })
  return { open, send, close: () => ws.close() }
}

// Waits for the browser's DevTools address until the deadline, or until `stopped` says the check is over.
async function endpoint(profile: string, deadline: number, stopped: () => boolean): Promise<string> {
  const file = path.join(profile, "DevToolsActivePort")
  while (!stopped()) {
    if (existsSync(file)) {
      const [port, route] = readFileSync(file, "utf8").trim().split("\n")
      return `ws://127.0.0.1:${port}${route}`
    }
    if (Date.now() >= deadline) throw new Error("browser did not start")
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error("check ended")
}

const isFacts = (value: unknown): value is PageFacts => isRecord(value) && typeof value.vw === "number" && isRecord(value.scope) && Array.isArray(value.frames)

export interface BrowserRun {
  bin: string
  file: string
  timeoutMs?: number
  startTimeoutMs?: number
  // Where the throwaway profile goes; absent: the process's temp folder (under tests, the run's own folder).
  tempRoot?: string
}

// Chromium's temp files go in the profile, so removing it removes them too. On Linux and macOS its lock socket sits in
// TMPDIR and a socket path must stay under ~104 characters, which a deep run folder breaks ("Socket path too long").
// The browser starts in the profile, so "." is the profile with a short path. Windows has no such socket.
export function browserTmp(profile: string, platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? profile : "."
}

// Kills the browser and waits (at most 3 s) for it to exit, so its profile folder is free.
async function stopBrowser(child: ReturnType<typeof spawn> | undefined): Promise<void> {
  if (child === undefined || child.pid === undefined) return
  const exited = child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise<void>((r) => child.once("exit", () => r()))
  child.kill("SIGKILL")
  await Promise.race([exited, new Promise((r) => setTimeout(r, 3000).unref())])
}

// The facts from each view; a board page has the desktop view only.
export async function collectFacts(run: BrowserRun): Promise<{ name: string; page: PageFacts }[]> {
  // Unreadable: the whole check is "not checked", as a page styled by the kit would look wrong without it.
  const kit = await readKitCss()
  const profile = await mkdtemp(path.join(run.tempRoot ?? tmpdir(), "got6-vcheck-"))
  let child: ReturnType<typeof spawn> | undefined
  let timer: NodeJS.Timeout | undefined
  let ended = false
  // The check's own time starts once the browser is up.
  const timedOut = (): Promise<never> =>
    new Promise<never>((_, rej) => {
      timer = setTimeout(() => rej(new Error("timed out")), run.timeoutMs ?? CHECK_TIMEOUT_MS)
    })
  const work = async (): Promise<{ name: string; page: PageFacts }[]> => {
    const url = await endpoint(profile, Date.now() + (run.startTimeoutMs ?? START_TIMEOUT_MS), () => ended)
    return Promise.race([read(url), timedOut()])
  }
  const read = async (url: string): Promise<{ name: string; page: PageFacts }[]> => {
    let session: string | undefined
    let loaded: (() => void) | undefined
    const client = connect(url, (method, params, sessionId) => {
      if (method === "Page.loadEventFired") loaded?.()
      if (method !== "Fetch.requestPaused" || !isRecord(params) || typeof params.requestId !== "string" || typeof params.request !== "object" || params.request === null) return
      const url = "url" in params.request && typeof params.request.url === "string" ? params.request.url : ""
      const requestId = params.requestId
      if (isKitCssUrl(url)) void client.send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: "text/css" }], body: Buffer.from(kit).toString("base64") }, sessionId ?? session).catch(() => undefined)
      else void client.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, sessionId ?? session).catch(() => undefined)
    })
    await client.open
    const target = await client.send("Target.createTarget", { url: "about:blank" })
    const targetId = isRecord(target) ? target.targetId : undefined
    const attached = await client.send("Target.attachToTarget", { targetId, flatten: true })
    session = isRecord(attached) && typeof attached.sessionId === "string" ? attached.sessionId : undefined
    const S = (method: string, params?: Record<string, unknown>): Promise<unknown> => client.send(method, params, session)
    await S("Page.enable")
    // The kit is answered from here; every other http(s) address and the kit's own file address are the only ones asked about.
    await S("Fetch.enable", { patterns: [{ urlPattern: "http://*" }, { urlPattern: "https://*" }, { urlPattern: `file://${KIT_CSS_PATH}*` }, { urlPattern: `file:///?:${KIT_CSS_PATH}*` }] })
    const out: { name: string; page: PageFacts }[] = []
    for (const view of VIEWS) {
      await S("Emulation.setDeviceMetricsOverride", { width: view.width, height: view.height, deviceScaleFactor: 1, mobile: false })
      // Read once the page has loaded (its stylesheets with it), then a short settle; a fixed wait read it unstyled under load.
      const load = new Promise<void>((r) => {
        loaded = r
      })
      await S("Page.navigate", { url: pathToFileURL(run.file).href })
      await load
      await new Promise((r) => setTimeout(r, SETTLE_MS))
      const evaluated = await S("Runtime.evaluate", { expression: COLLECT_SCRIPT, returnByValue: true })
      const value = isRecord(evaluated) && isRecord(evaluated.result) ? evaluated.result.value : undefined
      if (!isFacts(value)) throw new Error("page could not be read")
      out.push({ name: view.name, page: value })
      if (value.board) break
    }
    client.close()
    return out
  }
  // Everything after the profile exists is inside the try, so a throw anywhere (even from spawn) still removes it.
  try {
    child = spawn(run.bin, ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-extensions", "--no-first-run", "--hide-scrollbars", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore", cwd: profile, env: { ...process.env, TMPDIR: browserTmp(profile), TEMP: profile, TMP: profile } })
    const spawnFailed = new Promise<never>((_, rej) => {
      child?.once("error", rej)
      // A launcher that hands off and exits 0 is left to the start wait; a crash fails at once.
      child?.once("exit", (code, signal) => {
        if (code !== 0) rej(new Error(`browser exited (${signal ?? code})`))
      })
    })
    return await Promise.race([work(), spawnFailed])
  } finally {
    ended = true
    if (timer !== undefined) clearTimeout(timer)
    await stopBrowser(child)
    // Windows keeps the folder locked for a moment after the browser and its helpers exit: retry the removal.
    await rm(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }).catch(() => undefined)
  }
}

export interface PageChecker {
  check(file: string): Promise<CheckOutcome>
}

// One check at a time: the next waits for the one before. No browser on PATH, a timeout or any failure: "not checked".
export function createPageChecker(deps: { find?: () => string | null; facts?: typeof collectFacts; tempRoot?: string; timeoutMs?: number; startTimeoutMs?: number } = {}): PageChecker {
  let line: Promise<unknown> = Promise.resolve()
  const run = async (file: string): Promise<CheckOutcome> => {
    const bin = (deps.find ?? findChromium)()
    if (bin === null) return { state: "not_checked", reason: "no browser found" }
    try {
      const views = await (deps.facts ?? collectFacts)({ bin, file, ...(deps.tempRoot === undefined ? {} : { tempRoot: deps.tempRoot }), ...(deps.timeoutMs === undefined ? {} : { timeoutMs: deps.timeoutMs }), ...(deps.startTimeoutMs === undefined ? {} : { startTimeoutMs: deps.startTimeoutMs }) })
      return outcomeOf(views)
    } catch (error) {
      return { state: "not_checked", reason: error instanceof Error ? error.message : "failed" }
    }
  }
  return {
    check(file) {
      const next = line.then(() => run(file))
      line = next.catch(() => undefined)
      return next
    },
  }
}
