import { parseInstallView, type InstallTool, type InstallView } from "../../src/shared/install.js"
import { isRecord } from "../../src/shared/guards.js"
import { apiFetch } from "./apiFetch.js"

// Setup's install calls. The page names a tool; the commands live on the server.

async function call(method: "GET" | "POST", url: string): Promise<{ ok: boolean; status: number; body: unknown } | null> {
  try {
    const response = await apiFetch(url, method === "GET" ? { cache: "no-store" } : { method, headers: { "content-type": "application/json" }, body: "{}" })
    const body: unknown = await response.json().catch(() => null)
    return { ok: response.ok, status: response.status, body }
  } catch {
    return null
  }
}

// null when it could not be read (an older server, or a device: the install is PC only).
export async function fetchInstall(): Promise<InstallView | null> {
  const result = await call("GET", "/api/setup/install")
  return result?.ok ? parseInstallView(result.body) : null
}

export type StartAnswer = { ok: true; view: InstallView } | { ok: false; error: "busy" | "already" | "not_run" | "network" | "refused" }

export async function startInstall(tool: InstallTool): Promise<StartAnswer> {
  const result = await call("POST", `/api/setup/install/${tool}`)
  if (result === null) return { ok: false, error: "network" }
  const view = result.ok ? parseInstallView(result.body) : null
  if (view !== null) return { ok: true, view }
  const code = isRecord(result.body) ? result.body.error : undefined
  return { ok: false, error: code === "busy" || code === "already" || code === "not_run" ? code : "refused" }
}

export async function cancelInstall(): Promise<InstallView | null> {
  const result = await call("POST", "/api/setup/install-cancel")
  return result?.ok ? parseInstallView(result.body) : null
}

// Opens a terminal window on the PC with the tool's own name; null when it opened, else a short line.
export async function openSignIn(tool: InstallTool): Promise<string | null> {
  const result = await call("POST", `/api/setup/sign-in/${tool}`)
  if (result === null) return "Could not reach Got6."
  if (result.ok) return null
  const code = isRecord(result.body) ? result.body.error : undefined
  if (code === "busy") return "A window is opening."
  if (code === "no_terminal") return `No terminal found. Run ${tool} in a terminal yourself.`
  if (code === "not_found") return "It is not found yet. Check again."
  return "Could not open a terminal."
}
