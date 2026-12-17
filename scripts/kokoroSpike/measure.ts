// Dev only (#20 phase 0): runs the Kokoro measurement page in a browser over CDP and prints the report as JSON.
//   npx tsx scripts/kokoroSpike/measure.ts <folder> --browser <path to chrome or msedge> [--runs wasm:q8,webgpu:fp32]
//     [--headed] [--isolated]
import { spawn } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { startSpikeServer } from "./serve.js"

const args = process.argv.slice(2)
const option = (name: string): string | undefined => {
  const at = args.indexOf(name)
  return at >= 0 ? args[at + 1] : undefined
}
const folder = args[0]
const browser = option("--browser")
if (folder === undefined || folder.startsWith("--") || browser === undefined) {
  console.error("Usage: npx tsx scripts/kokoroSpike/measure.ts <folder> --browser <chrome or msedge> [--runs ...] [--headed] [--isolated]")
  process.exit(1)
}
const runs = option("--runs") ?? "wasm:q8,wasm:q8f16,webgpu:fp32,webgpu:fp16"
const port = 5199
const debugPort = 9333
const server = await startSpikeServer(folder, port, args.includes("--isolated"))
const profile = mkdtempSync(path.join(os.tmpdir(), "kokoro-spike-"))
const child = spawn(
  browser,
  [
    ...(args.includes("--headed") ? [] : ["--headless=new"]),
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    "--enable-unsafe-webgpu",
    "--no-first-run",
    "--autoplay-policy=no-user-gesture-required",
    "about:blank",
  ],
  { stdio: "ignore" },
)
// Also when the browser never starts: the profile folder goes when this script ends.
process.on("exit", () => {
  child.kill()
  rmSync(profile, { recursive: true, force: true })
})

async function pageSocket(): Promise<string> {
  for (let tries = 0; tries < 50; tries++) {
    try {
      const targets = (await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[]
      const page = targets.find((target) => target.type === "page")
      if (page) return page.webSocketDebuggerUrl
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error("browser did not start")
}

const socket = new WebSocket(await pageSocket())
await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }))
let nextId = 1
const pending = new Map<number, (value: unknown) => void>()
socket.addEventListener("message", (event) => {
  const message = JSON.parse(String(event.data)) as { id?: number; result?: unknown; method?: string; params?: { args?: { value?: unknown }[] } }
  if (message.id !== undefined) pending.get(message.id)?.(message.result)
  if (message.method === "Runtime.consoleAPICalled") console.error("page:", message.params?.args?.map((arg) => arg.value).join(" "))
})
const send = (method: string, params: Record<string, unknown> = {}): Promise<unknown> =>
  new Promise((resolve) => {
    const id = nextId++
    pending.set(id, resolve)
    socket.send(JSON.stringify({ id, method, params }))
  })
const evaluate = async (expression: string): Promise<unknown> => ((await send("Runtime.evaluate", { expression, returnByValue: true })) as { result: { value?: unknown } }).result.value

try {
  await send("Runtime.enable")
  await send("Page.navigate", { url: `${server.url}?auto=1&runs=${encodeURIComponent(runs)}` })
  const deadline = Date.now() + 30 * 60_000
  while (Date.now() < deadline) {
    if ((await evaluate("document.title")) === "done") break
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  console.error(await evaluate("document.getElementById('out').textContent"))
  console.log(JSON.stringify(await evaluate("window.spikeReport"), null, 2))
} finally {
  socket.close()
  child.kill()
  await server.close()
  await new Promise((resolve) => setTimeout(resolve, 1000))
  rmSync(profile, { recursive: true, force: true })
}
