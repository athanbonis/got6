import type { FastifyInstance, FastifyReply } from "fastify"
import { isActionInput, isExtensionName, MAX_CONFIRMED, type ActionError, type ExtensionsView, type PanelsView, type SetupError } from "../../shared/extensions.js"
import { isRecord } from "../../shared/guards.js"
import { prepareAction, type ActionDeps } from "./extensionActions.js"
import type { Extensions } from "./extensions.js"
import { stringField, stringParam } from "../core/requestParams.js"

import { fileURLToPath } from "node:url"
import { splitBuiltIn, switchBuiltIn } from "./builtInExtensions.js"

// The folder holding extensions/ (and dist/): three up from src/server/extensions and from dist/server/extensions.
export const APP_ROOT = fileURLToPath(new URL("../../../", import.meta.url))
const BODY_LIMIT = 8 * 1024
const MAX_FOLDER_LENGTH = 1024

const ACTION_STATUS: Record<ActionError, number> = { not_found: 404, busy: 409, refused: 422, outside_roots: 422, sign_in: 502, setup: 502, failed: 502 }
const SETUP_STATUS: Record<SetupError, number> = { not_found: 404, busy: 409, bad_settings: 422, sign_in: 502, setup: 502, failed: 502 }

// What actions need besides the extensions: grants, git, Got6's own folder and the agent kinds with their allow-lists.
export type ActionRouteDeps = Omit<ActionDeps, "extensions"> & { isKind: (kind: string) => boolean }

// Extensions (beta). Off by default; while off only the view and the switch answer, and nothing runs.
export function registerExtensionRoutes(app: FastifyInstance, extensions: Extensions, actions?: ActionRouteDeps, root: string = APP_ROOT): void {
  app.get("/api/extensions", async (): Promise<ExtensionsView> => {
    if (!extensions.enabled()) return { enabled: false, extensions: [], builtIn: [] }
    const { builtIn, others } = await splitBuiltIn(extensions, root, await extensions.list())
    return { enabled: true, extensions: others, builtIn }
  })

  // One click: links the shipped folder and turns it on, or turns it off.
  app.put("/api/extensions/built-in/:name/on", { bodyLimit: 1024 }, async (request, reply) => {
    if (!extensions.enabled()) return reply.code(404).send({ error: "extensions_off" })
    const on = isRecord(request.body) ? request.body.on : undefined
    if (typeof on !== "boolean") return reply.code(400).send({ error: "invalid_body" })
    const done = await switchBuiltIn(extensions, root, stringParam(request, "name"), on)
    if (done === "ok") return reply.code(204).send()
    return done === "unknown" ? reply.code(404).send({ error: "not_found" }) : reply.code(502).send({ error: "failed", message: "Could not turn it on. Its folder is missing or not readable." })
  })

  app.put("/api/extensions/enabled", { bodyLimit: 1024 }, async (request, reply) => {
    const on = isRecord(request.body) ? request.body.on : undefined
    if (typeof on !== "boolean") return reply.code(400).send({ error: "invalid_body" })
    await extensions.setEnabled(on)
    return reply.code(204).send()
  })

  app.get("/api/extensions/panels", async (): Promise<PanelsView> => ({ enabled: extensions.enabled(), panels: await extensions.panels() }))

  const off = (reply: FastifyReply) => reply.code(404).send({ error: "extensions_off" })

  // The panel's own "run again now" button; the page then reads the panels as usual.
  app.post("/api/extensions/:name/panels/:panel/refresh", { bodyLimit: 1024 }, async (request, reply) => {
    if (!extensions.enabled()) return off(reply)
    return (await extensions.refreshPanel(stringParam(request, "name"), stringParam(request, "panel"))) ? reply.code(204).send() : reply.code(404).send({ error: "not_found" })
  })
  const folderOf = (body: unknown): string | null => {
    const folder = stringField(body, "folder")?.trim() ?? ""
    return folder === "" || folder.length > MAX_FOLDER_LENGTH ? null : folder
  }

  // Shows what it would run; runs nothing.
  app.post("/api/extensions/preview", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (!extensions.enabled()) return off(reply)
    const folder = folderOf(request.body)
    if (folder === null) return reply.code(400).send({ error: "invalid_body" })
    const result = await extensions.preview(folder)
    return result.ok ? { summary: result.summary, hash: result.hash } : reply.code(400).send({ error: result.error, message: result.message })
  })

  // "Yes, install": the hash ties it to the extension.json the owner saw.
  app.post("/api/extensions", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (!extensions.enabled()) return off(reply)
    const folder = folderOf(request.body)
    const hash = stringField(request.body, "hash")
    if (folder === null || hash === null || !/^[a-f0-9]{64}$/.test(hash)) return reply.code(400).send({ error: "invalid_body" })
    const result = await extensions.install(folder, hash)
    if (result.ok) return reply.code(201).send({ ok: true })
    return reply.code(result.error === "changed" || result.error === "name_taken" ? 409 : 400).send({ error: result.error, message: result.message })
  })

  app.put("/api/extensions/:name/on", { bodyLimit: 1024 }, async (request, reply) => {
    if (!extensions.enabled()) return off(reply)
    const on = isRecord(request.body) ? request.body.on : undefined
    if (typeof on !== "boolean") return reply.code(400).send({ error: "invalid_body" })
    return (await extensions.setOn(stringParam(request, "name"), on)) ? reply.code(204).send() : reply.code(404).send({ error: "not_found" })
  })

  app.put("/api/extensions/:name/settings", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (!extensions.enabled()) return off(reply)
    const values = isRecord(request.body) ? request.body.values : undefined
    if (!isRecord(values)) return reply.code(400).send({ error: "invalid_body" })
    const result = await extensions.setSettings(stringParam(request, "name"), values)
    if (result.ok) return reply.code(204).send()
    return reply.code(result.error === "not_found" ? 404 : result.error === "changed" ? 409 : 400).send({ error: result.error, message: result.message })
  })

  // Runs the action's command and grants the folder it prepared; the page then opens the space and starts the agent.
  app.post("/api/extensions/:name/actions/:action", { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    if (!extensions.enabled() || actions === undefined) return off(reply)
    const body = isRecord(request.body) ? request.body : {}
    const kind = typeof body.kind === "string" ? body.kind : ""
    const input = body.input ?? {}
    if (!actions.isKind(kind) || !isActionInput(input)) return reply.code(400).send({ error: "invalid_body" })
    const { isKind: _isKind, ...deps } = actions
    const answer = await prepareAction({ ...deps, extensions }, stringParam(request, "name"), stringParam(request, "action"), input, kind)
    return reply.code(answer.ok ? 200 : ACTION_STATUS[answer.error]).send(answer)
  })

  // Runs its setup command when the owner clicks. `confirmed` holds the ids of steps the owner said yes to.
  app.post("/api/extensions/:name/setup", { bodyLimit: 1024 }, async (request, reply) => {
    if (!extensions.enabled()) return off(reply)
    const confirmed = isRecord(request.body) ? (request.body.confirmed ?? []) : []
    if (!Array.isArray(confirmed) || confirmed.length > MAX_CONFIRMED || !confirmed.every(isExtensionName)) return reply.code(400).send({ error: "invalid_body" })
    const answer = await extensions.runSetup(stringParam(request, "name"), confirmed)
    return reply.code(answer.ok ? 200 : SETUP_STATUS[answer.error]).send(answer)
  })

  // The page asks about the data folder first, so the answer is required.
  app.post("/api/extensions/:name/remove", { bodyLimit: 1024 }, async (request, reply) => {
    if (!extensions.enabled()) return off(reply)
    const data = stringField(request.body, "data")
    if (data !== "keep" && data !== "delete") return reply.code(400).send({ error: "invalid_body" })
    return (await extensions.remove(stringParam(request, "name"), data === "delete")) ? reply.code(204).send() : reply.code(404).send({ error: "not_found" })
  })
}
