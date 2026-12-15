import type { FastifyInstance } from "fastify"
import { isInstallTool, type InstallTool } from "../../shared/install.js"
import { fromLead } from "../core/leadHeader.js"
import { stringParam } from "../core/requestParams.js"
import type { TerminalResult } from "../shell/terminalWindow.js"
import type { Installer } from "./installRunner.js"

// Install a missing agent CLI from Setup, and sign in to it. PC only (see phone/hostOnly.ts) and never the lead's:
// it changes the owner's computer. The browser names a tool; the commands are on the server.

export interface InstallRouteDeps {
  installer: Installer
  // The program to open in a terminal window to sign in, with the PATH it needs; null when the tool is not found.
  signInRun: (tool: InstallTool) => { command: string; env: Record<string, string> } | null
  openTerminal?: (run: { command: string; env: Record<string, string> }) => Promise<TerminalResult>
  now?: () => number
}

const BODY_LIMIT = 256
// A second click on "Sign in" within this long is not a second window.
const WINDOW_GAP_MS = 3000

export function registerInstallRoutes(app: FastifyInstance, deps: InstallRouteDeps): void {
  const { installer } = deps
  const opened = new Map<InstallTool, number>()

  app.get("/api/setup/install", async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "owner_only" })
    return reply.send(installer.view())
  })

  app.post("/api/setup/install/:tool", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "owner_only" })
    const tool = stringParam(request, "tool")
    if (!isInstallTool(tool)) return reply.code(400).send({ error: "bad_tool" })
    const result = await installer.start(tool)
    if (!result.ok) return reply.code(409).send({ error: result.error })
    return reply.code(202).send(installer.view())
  })

  app.post("/api/setup/install-cancel", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "owner_only" })
    installer.cancel()
    return reply.send(installer.view())
  })

  app.post("/api/setup/sign-in/:tool", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "owner_only" })
    const tool = stringParam(request, "tool")
    if (!isInstallTool(tool)) return reply.code(400).send({ error: "bad_tool" })
    if (!deps.openTerminal) return reply.code(409).send({ error: "no_terminal" })
    const run = deps.signInRun(tool)
    if (run === null) return reply.code(409).send({ error: "not_found" })
    const now = (deps.now ?? Date.now)()
    if (now - (opened.get(tool) ?? -Infinity) < WINDOW_GAP_MS) return reply.code(429).send({ error: "busy" })
    opened.set(tool, now)
    const result = await deps.openTerminal(run)
    if (result.ok) return reply.code(204).send()
    opened.delete(tool)
    return reply.code(result.error === "failed" ? 500 : 409).send({ error: result.error })
  })
}
