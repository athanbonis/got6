import { readdir } from "node:fs/promises"
import path from "node:path"
import type { FastifyInstance } from "fastify"
import type { ActivityEntry } from "../../shared/activity.js"
import type { Decision } from "../../shared/leadDesk.js"
import { parseProofFacts, proofArgs, raisedCardIn, shotPair, type ProofSources } from "../../shared/proofFacts.js"
import { checkPrRef } from "../../shared/prWatch.js"
import { remoteRepoSpec } from "../../shared/repoSpec.js"
import { REPORTS_DIR, reportFolders } from "../../shared/visualGate.js"
import type { Message } from "../../shared/types.js"
import type { GhRunner } from "../core/gh.js"
import { stringParam } from "../core/requestParams.js"
import type { ActivityLog } from "../messages/activityLog.js"
import { readOriginUrl } from "../prs/agentPrs.js"

// GET /api/lead-desk/decisions/:id/proof: the real sources behind a proof card, each only when there is one.
//  - files and CI: `gh pr view` of the PR the card names (cached a minute).
//  - shots: before.* and after.* in the agent's own report folder for that PR or branch (.superpowers/design/reports/<branch or PR>/).
//  - replyId: the lead reply whose log shows it made this card; its measured usage is "Spent".
// The shots are paths the image route (/api/local-image) still checks against the allowed folders.

export interface ProofDeps {
  card: (id: string) => Decision | undefined
  agent: (paneId: string) => { cwd: string; branch: string | null } | null
  leadPaneId: () => string | null
  messages: () => readonly Message[]
  log: Pick<ActivityLog, "read">
  gh: GhRunner | null
  now: () => number
  readOrigin?: (cwd: string) => Promise<string | null>
}

const TTL_MS = 60_000
const MAX_REPLIES = 4
const MAX_PAGES = 20

async function replyFor(deps: ProofDeps, card: Decision): Promise<string | undefined> {
  if (card.sourceId !== undefined) return card.sourceId
  const lead = deps.leadPaneId()
  if (lead === null || card.raisedBy !== undefined) return undefined
  const after = Date.parse(card.at)
  const candidates = deps.messages()
    .filter((message): message is Extract<Message, { kind: "reply" }> => message.kind === "reply" && message.paneId === lead && message.activity !== undefined && Date.parse(message.at) >= after)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .slice(0, MAX_REPLIES)
  for (const reply of candidates) {
    const entries: ActivityEntry[] = []
    let from = 0
    for (let pages = 0; pages < MAX_PAGES && reply.activity !== undefined; pages++) {
      const page = await deps.log.read(lead, reply.activity, from)
      if (page === null) break
      entries.push(...page.entries)
      if (page.next === null) break
      from = page.next
    }
    if (raisedCardIn(entries, card.id)) return reply.id
  }
  return undefined
}

async function shotsFor(folder: string, branch: string | null, pr: number | null): Promise<ProofSources["shots"] | undefined> {
  const root = path.resolve(folder, REPORTS_DIR)
  for (const name of reportFolders(branch, pr)) {
    const dir = path.resolve(root, name)
    if (!dir.startsWith(root + path.sep)) continue
    const names = await readdir(dir, { withFileTypes: true }).then((entries) => entries.filter((entry) => entry.isFile()).map((entry) => entry.name)).catch(() => [])
    const pair = shotPair(names)
    if (pair !== null) return { before: path.join(dir, pair.before), after: path.join(dir, pair.after) }
  }
  return undefined
}

export function registerProofRoute(app: FastifyInstance, deps: ProofDeps): void {
  const kept = new Map<string, { at: number; facts: ReturnType<typeof parseProofFacts> }>()
  const readOrigin = deps.readOrigin ?? readOriginUrl

  const factsOf = async (repo: string, number: number): Promise<ReturnType<typeof parseProofFacts>> => {
    const key = `${repo}#${number}`
    const hit = kept.get(key)
    if (hit !== undefined && deps.now() - hit.at < TTL_MS) return hit.facts
    const answer = deps.gh === null ? null : await deps.gh(proofArgs(repo, number)).catch(() => null)
    const facts = answer === null || answer.missing || answer.code !== 0 ? {} : parseProofFacts(answer.stdout)
    // Only a real answer is kept; a failed look is asked again.
    if (answer !== null && answer.code === 0) kept.set(key, { at: deps.now(), facts })
    return facts
  }

  app.get("/api/lead-desk/decisions/:id/proof", async (request, reply) => {
    const card = deps.card(stringParam(request, "id"))
    if (card === undefined) return reply.code(404).send({ error: "not_found" })
    const agent = card.about.paneId === null ? null : deps.agent(card.about.paneId)
    const given = card.about.pr
    const parsed = given === null ? null : checkPrRef(given, undefined)
    // "#12": the repo is the agent's checkout's origin.
    let ref = parsed
    if (ref === null && given !== null && agent !== null) {
      const number = /^#(\d{1,7})$/.exec(given)?.[1]
      const spec = number === undefined ? null : remoteRepoSpec((await readOrigin(agent.cwd).catch(() => null)) ?? "")
      if (number !== undefined && spec !== null) ref = { repo: `${spec.org}/${spec.repo}`, number: Number(number) }
    }
    const facts = ref === null ? {} : await factsOf(ref.repo, ref.number)
    const shots = agent === null ? undefined : await shotsFor(agent.cwd, agent.branch, ref?.number ?? null)
    const replyId = await replyFor(deps, card).catch(() => undefined)
    const body: ProofSources = { ...facts, ...(shots === undefined ? {} : { shots }), ...(replyId === undefined ? {} : { replyId }) }
    return reply.header("cache-control", "no-store").send(body)
  })
}
