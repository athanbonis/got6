import type { FastifyInstance } from "fastify"
import { parseCursor } from "../../shared/screen.js"
import type { ActivityEntry } from "../../shared/activity.js"
import { isActivityId, spaceOfLines, type ActivityLog } from "./activityLog.js"
import { screenPage, type ScreenQuery } from "./agentScreen.js"
import { queryText, stringParam } from "../core/requestParams.js"
import type { Store } from "./store.js"
import { tokenReadout, usageRecordsOf, type UsageRecord } from "../usage/tokenReadout.js"
import { costReadout, countMergedPrs, detailRecordsOf, type DetailRecord, type MergedPlace } from "../usage/costReadout.js"
import { spaceUsage } from "../usage/spaceUsage.js"
import { replyUsage } from "../usage/replyUsage.js"
import type { AgentAccountView } from "../usage/agentAccounts.js"
import type { CacheWrite } from "../../shared/prices.js"

// What the dollar figures need: the model of an agent now, the cache lifetime, and (when gh is there) whether a branch is merged.
export interface CostWiring {
  modelOf: (paneId: string) => string | null
  cacheTtl: () => CacheWrite
  merged?: (place: MergedPlace) => Promise<boolean | null>
}

// Which space an agent is in now, and the name of a space that exists now.
export interface SpaceWiring {
  spaceOf: (paneId: string) => string | null
  labelOf: (spaceId: string) => string | null
}

const MAX_FROM_DIGITS = 9
const MAX_CURSOR = 19
const MAX_ID = 128
const MAX_USAGE_PAGES = 50

// The screen query: at most one of after, before (cursors) and message (a reply's id); none is the latest page.
function screenQuery(after: string | null | undefined, before: string | null | undefined, message: string | null | undefined): ScreenQuery | null {
  if (after === null || before === null || message === null) return null
  if ([after, before, message].filter((value) => value !== undefined).length > 1) return null
  if (after !== undefined) {
    const cursor = parseCursor(after)
    return cursor === null ? null : { mode: "after", cursor }
  }
  if (before !== undefined) {
    const cursor = parseCursor(before)
    return cursor === null ? null : { mode: "before", cursor }
  }
  return message === undefined ? { mode: "latest" } : { mode: "message", id: message }
}

// A reply's "What it did" log, page by page, and an agent's whole screen. Behind the session gate like every page route.
export function registerActivityRoutes(app: FastifyInstance, deps: { store: Pick<Store, "get" | "all">; log: Pick<ActivityLog, "read" | "lines" | "summaries">; readout?: { leadPaneId: () => string | null; accounts?: () => ReadonlyMap<string, AgentAccountView>; names: () => ReadonlyMap<string, string>; now: () => number; cost?: CostWiring; spaces?: SpaceWiring } }): void {
  app.get("/api/messages/:id/activity", async (request, reply) => {
    const message = deps.store.get(stringParam(request, "id"))
    if (message === undefined || message.kind !== "reply" || message.activity === undefined) return reply.code(404).send({ error: "not_found" })
    const raw = queryText(request, "from", MAX_FROM_DIGITS)
    if (raw === null || (raw !== undefined && !/^\d+$/.test(raw))) return reply.code(400).send({ error: "bad_request" })
    const page = await deps.log.read(message.paneId, message.activity, raw === undefined ? 0 : Number(raw))
    if (page === null) return reply.code(404).send({ error: "not_found" })
    return page
  })

  // What the reply cost, measured: its turn's usage steps added up; 404 when nothing was measured.
  app.get("/api/messages/:id/usage", async (request, reply) => {
    const message = deps.store.get(stringParam(request, "id"))
    if (message === undefined || message.kind !== "reply" || message.activity === undefined) return reply.code(404).send({ error: "not_found" })
    const entries: ActivityEntry[] = []
    let from = 0
    for (let pages = 0; pages < MAX_USAGE_PAGES; pages++) {
      const page = await deps.log.read(message.paneId, message.activity, from)
      if (page === null) break
      entries.push(...page.entries)
      if (page.next === null) break
      from = page.next
    }
    const usage = replyUsage(entries)
    return usage === null ? reply.code(404).send({ error: "not_found" }) : usage
  })

  // Fresh tokens today and over 7 days, the lead's share, each agent, and cache reads apart.
  const { readout } = deps
  if (readout) {
    app.get("/api/token-readout", async () => {
      const records: UsageRecord[] = []
      const details: DetailRecord[] = []
      const logSpaces = new Map<string, string>()
      const summaries = await deps.log.summaries()
      for (const { paneId } of summaries) {
        const lines = await deps.log.lines(paneId)
        records.push(...usageRecordsOf(paneId, lines))
        details.push(...detailRecordsOf(paneId, lines))
        const logged = spaceOfLines(lines)
        if (logged !== null) logSpaces.set(paneId, logged)
      }
      const base = tokenReadout({ records, leadPaneId: readout.leadPaneId(), names: readout.names(), now: readout.now(), ...(readout.accounts ? { accounts: readout.accounts() } : {}) })
      const { cost } = readout
      const now = readout.now()
      // A live agent's space now, else the one its log names.
      const spaces = readout.spaces === undefined ? {} : { spaces: spaceUsage({ records, details, readout: base, spaceOf: (paneId) => readout.spaces?.spaceOf(paneId) ?? logSpaces.get(paneId) ?? null, labelOf: readout.spaces.labelOf, modelOf: cost?.modelOf ?? (() => null), cacheTtl: cost?.cacheTtl() ?? "1h", now }) }
      if (!cost) return { ...base, ...spaces }
      const weekFrom = now - 7 * 24 * 60 * 60_000
      const mergedPrs = cost.merged === undefined ? null : await countMergedPrs(summaries, weekFrom, cost.merged).catch(() => null)
      return { ...base, ...spaces, cost: costReadout({ records: details, leadPaneId: readout.leadPaneId(), modelOf: cost.modelOf, cacheTtl: cost.cacheTtl(), mergedPrs, now }) }
    })
  }

  // Read-only: the agent's prompts, replies and log steps, oldest first; works for an ended agent too.
  app.get("/api/agents/:paneId/screen", async (request, reply) => {
    const paneId = stringParam(request, "paneId")
    if (!isActivityId(paneId)) return reply.code(404).send({ error: "not_found" })
    const query = screenQuery(queryText(request, "after", MAX_CURSOR), queryText(request, "before", MAX_CURSOR), queryText(request, "message", MAX_ID))
    if (query === null) return reply.code(400).send({ error: "bad_request" })
    const lines = await deps.log.lines(paneId)
    const messages = deps.store.all().filter((message) => message.paneId === paneId)
    return screenPage(lines, messages, query)
  })
}
