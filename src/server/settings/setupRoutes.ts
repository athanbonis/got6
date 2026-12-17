import type { FastifyInstance, FastifyRequest } from "fastify"
import { CHECK_IDS, finished, isCheckId, parsePicks, SETUP_STEPS, shouldShowSetup, skippedAll, skippedNew, withOutcome, withPicks, type HooksView, type SetupCheck, type CheckId, type SetupStep } from "../../shared/firstRun.js"
import type { FoundSnapshot } from "../../shared/foundSnapshot.js"
import { isRecord } from "../../shared/guards.js"
import type { FolderCheck } from "../repos/folderCheck.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { FirstRunStore } from "./firstRunStore.js"
import type { Choices } from "./agentChoices.js"
import { fromLead } from "../core/leadHeader.js"
import { stringParam } from "../core/requestParams.js"

export interface SetupDeps {
  firstRun: FirstRunStore
  // One check; each answers on its own so a slow one does not hold up the rest.
  // account: also who is signed in, for the owner's page on this computer only.
  check: (id: CheckId, want: { account: boolean }) => Promise<SetupCheck>
  // "Which agents do you use": the choices and their checks. Without it the routes answer an empty list.
  choices?: Choices
  // The same code as `got6 setup`: old entries in the Claude Code settings, and their removal. Without it the page shows the command.
  hooks?: { state(): Promise<HooksView>; apply(): Promise<string[]> }
  // "Your projects": folders agents worked in, offered as spaces; read-only. Without it the step shows nothing found.
  // It answers a snapshot each time a source finishes.
  projects?: (spaceHomes: readonly string[]) => AsyncIterable<FoundSnapshot>
  // "Add a folder...": one typed path checked read-only; without it the box answers bad_folder.
  folder?: (input: unknown, spaceHomes: readonly string[]) => Promise<FolderCheck>
}

export interface SetupRouteDeps {
  setup: SetupDeps
  poller: { current(): EngineSnapshot | null }
  // A paired device asked: like the lead, it never gets an email, plan or account name (invariant 17).
  fromDevice?: (request: FastifyRequest) => boolean
  // Every space's home folder now.
  spaceHomes?: () => string[]
}

const SETUP_BODY_LIMIT = 4096
const UNKNOWN: HooksView = { state: "unknown", items: [] }

function isStep(value: unknown): value is SetupStep {
  return SETUP_STEPS.some((step) => step === value)
}

export function registerSetupRoutes(app: FastifyInstance, deps: SetupRouteDeps): void {
  const { setup, poller } = deps
  const { firstRun } = setup

  app.get("/api/setup", async (_request, reply) => {
    const progress = firstRun.progress()
    const spaceCount = poller.current()?.spaces.length ?? 0
    return reply.send({ show: shouldShowSetup({ progress, spaceCount }), progress })
  })

  app.put("/api/setup/progress", { bodyLimit: SETUP_BODY_LIMIT }, async (request, reply) => {
    const body = isRecord(request.body) ? request.body : {}
    if (body.skipAll === true) {
      const shown = Array.isArray(body.shown) ? body.shown.filter(isStep) : []
      await firstRun.update((current) => skippedAll(current, shown))
      return reply.send(firstRun.progress())
    }
    if (body.skipNew === true) {
      const shown = Array.isArray(body.shown) ? body.shown.filter(isStep) : []
      await firstRun.update((current) => skippedNew(current, shown))
      return reply.send(firstRun.progress())
    }
    if (body.finished === true) {
      await firstRun.update(finished)
      return reply.send(firstRun.progress())
    }
    if (!isStep(body.step) || (body.outcome !== "done" && body.outcome !== "skipped")) return reply.code(400).send({ error: "bad_request" })
    const { step, outcome } = body
    await firstRun.update((current) => withOutcome(current, step, outcome))
    return reply.send(firstRun.progress())
  })

  const check = async (id: CheckId, request: FastifyRequest): Promise<SetupCheck> => {
    const account = deps.fromDevice?.(request) !== true && !fromLead(request)
    const done = await setup.check(id, { account })
    return account ? done : { ...done, account: null }
  }

  app.get("/api/setup/checks", async (request, reply) => reply.send({ checks: await Promise.all(CHECK_IDS.map((id) => check(id, request))) }))

  app.get("/api/setup/checks/:id", async (request, reply) => {
    const id = stringParam(request, "id")
    if (!isCheckId(id)) return reply.code(404).send({ error: "not_found" })
    return reply.send(await check(id, request))
  })

  // Which agents and providers the owner uses. Choices carry no account name, so nothing here is hidden from a device or the lead.
  const picksNow = (): string[] => {
    const known = setup.choices?.ids() ?? []
    return parsePicks(firstRun.progress().picks).filter((id) => known.includes(id))
  }

  app.get("/api/setup/choices", async (_request, reply) => reply.send({ choices: (await setup.choices?.all()) ?? [], picks: picksNow() }))

  app.get("/api/setup/choices/:id", async (request, reply) => {
    const choice = await setup.choices?.one(stringParam(request, "id"))
    return choice === undefined || choice === null ? reply.code(404).send({ error: "not_found" }) : reply.send(choice)
  })

  // Saves the ids only; picking starts, installs and changes nothing else. The lead never changes it.
  app.put("/api/setup/picks", { bodyLimit: SETUP_BODY_LIMIT }, async (request, reply) => {
    if (fromLead(request)) return reply.code(403).send({ error: "forbidden" })
    const raw = isRecord(request.body) ? request.body.picks : undefined
    const known = setup.choices?.ids() ?? []
    if (!Array.isArray(raw) || raw.length > known.length || !raw.every((id) => typeof id === "string" && known.includes(id))) return reply.code(400).send({ error: "bad_request" })
    const picks = raw.filter((id): id is string => typeof id === "string")
    await firstRun.update((current) => withPicks(current, picks))
    return reply.send({ picks: picksNow() })
  })

  // One JSON line per snapshot, sent as it is ready; the last has done: true.
  app.get("/api/setup/projects", async (request, reply) => {
    reply.hijack()
    const res = reply.raw
    res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" })
    let open = true
    request.raw.on("close", () => (open = false))
    const homes = deps.spaceHomes?.() ?? []
    try {
      for await (const snapshot of setup.projects?.(homes) ?? []) {
        if (!open) break
        res.write(`${JSON.stringify(snapshot)}\n`)
      }
    } catch {
      // The page sees a stream that ended without done: true, and offers to look again.
    }
    res.end()
  })

  app.post("/api/setup/folder-check", { bodyLimit: SETUP_BODY_LIMIT }, async (request, reply) => {
    const done = await (setup.folder?.(isRecord(request.body) ? request.body.path : undefined, deps.spaceHomes?.() ?? []) ?? Promise.resolve<FolderCheck>({ ok: false, error: "bad_folder" })).catch((): FolderCheck => ({ ok: false, error: "bad_folder" }))
    return done.ok ? reply.send({ project: done.project }) : reply.code(400).send({ error: done.error })
  })

  app.get("/api/setup/hooks", async (_request, reply) => {
    if (!setup.hooks) return reply.send({ state: "unknown", items: [], manual: true })
    return reply.send(await setup.hooks.state().catch((): HooksView => UNKNOWN))
  })

  // Removes old entries from the user's Claude Code settings through the same code as `got6 setup`; only on an explicit confirm.
  app.post("/api/setup/hooks", { bodyLimit: SETUP_BODY_LIMIT }, async (request, reply) => {
    if (!isRecord(request.body) || request.body.confirm !== true) return reply.code(400).send({ error: "confirm_needed" })
    if (!setup.hooks) return reply.code(404).send({ error: "manual" })
    try {
      const lines = await setup.hooks.apply()
      return reply.send({ ...(await setup.hooks.state().catch((): HooksView => UNKNOWN)), lines })
    } catch (error) {
      return reply.code(500).send({ error: "setup_failed", detail: error instanceof Error ? error.message : String(error) })
    }
  })
}
