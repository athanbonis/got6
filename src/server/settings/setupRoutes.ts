import type { FastifyInstance, FastifyRequest } from "fastify"
import { ALL_CHECK_IDS, finished, isSetupCheckId, SETUP_STEPS, shouldShowSetup, skippedAll, skippedNew, withOutcome, type HooksView, type SetupCheck, type SetupCheckId, type SetupStep } from "../../shared/firstRun.js"
import type { FoundProject } from "../../shared/foundProjects.js"
import { isRecord } from "../../shared/guards.js"
import type { FolderCheck } from "../repos/folderCheck.js"
import type { EngineSnapshot } from "../engine/engine.js"
import type { FirstRunStore } from "./firstRunStore.js"
import { fromLead } from "../core/leadHeader.js"
import { stringParam } from "../core/requestParams.js"

export interface SetupDeps {
  firstRun: FirstRunStore
  // One check; each answers on its own so a slow one does not hold up the rest.
  // account: also who is signed in, for the owner's page on this computer only.
  check: (id: SetupCheckId, want: { account: boolean }) => Promise<SetupCheck>
  // The same code as `got6 setup`: old entries in the Claude Code settings, and their removal. Without it the page shows the command.
  hooks?: { state(): Promise<HooksView>; apply(): Promise<string[]> }
  // "Your projects": folders agents worked in, offered as spaces; read-only. Without it the step shows nothing found.
  projects?: (spaceHomes: readonly string[]) => Promise<{ projects: FoundProject[]; notes: string[] }>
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
    const current = firstRun.progress()
    if (body.skipAll === true) {
      const shown = Array.isArray(body.shown) ? body.shown.filter(isStep) : []
      await firstRun.save(skippedAll(current, shown))
      return reply.send(firstRun.progress())
    }
    if (body.skipNew === true) {
      const shown = Array.isArray(body.shown) ? body.shown.filter(isStep) : []
      await firstRun.save(skippedNew(current, shown))
      return reply.send(firstRun.progress())
    }
    if (body.finished === true) {
      await firstRun.save(finished(current))
      return reply.send(firstRun.progress())
    }
    if (!isStep(body.step) || (body.outcome !== "done" && body.outcome !== "skipped")) return reply.code(400).send({ error: "bad_request" })
    await firstRun.save(withOutcome(current, body.step, body.outcome))
    return reply.send(firstRun.progress())
  })

  const check = async (id: SetupCheckId, request: FastifyRequest): Promise<SetupCheck> => {
    const account = deps.fromDevice?.(request) !== true && !fromLead(request)
    const done = await setup.check(id, { account })
    return account ? done : { ...done, account: null }
  }

  app.get("/api/setup/checks", async (request, reply) => reply.send({ checks: await Promise.all(ALL_CHECK_IDS.map((id) => check(id, request))) }))

  app.get("/api/setup/checks/:id", async (request, reply) => {
    const id = stringParam(request, "id")
    if (!isSetupCheckId(id)) return reply.code(404).send({ error: "not_found" })
    return reply.send(await check(id, request))
  })

  app.get("/api/setup/projects", async (_request, reply) => {
    if (!setup.projects) return reply.send({ projects: [], notes: [] })
    const found = await setup.projects(deps.spaceHomes?.() ?? []).catch(() => ({ projects: [] as FoundProject[], notes: [] as string[] }))
    return reply.send(found)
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
