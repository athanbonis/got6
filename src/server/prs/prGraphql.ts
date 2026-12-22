import type { PrState } from "../../shared/autoLinks.js"
import { isRecord } from "../../shared/guards.js"
import type { CheckInfo, CheckResult, PrSnapshot, ReviewInfo } from "./prEvents.js"

// One `gh api graphql` call for all of a space's PRs. Owner, repo and number go in as variables, never in the query text.

export interface PrRef {
  owner: string
  repo: string
  number: number
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
const REPO = /^[A-Za-z0-9._-]{1,100}$/
// Plain, bot ([bot]) and Enterprise Managed User (name_shortcode) logins.
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}(?:_[A-Za-z0-9]{1,20})?(?:\[bot\])?$/
const OID = /^[0-9a-f]{7,64}$/
const FAILED = new Set(["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"])
const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"])
const MAX_NAME = 60
const MAX_TITLE = 200

const FIELDS = `fragment F on PullRequest {
  title state merged isDraft mergeStateStatus reviewDecision headRefOid
  latestReviews(first: 20) { nodes { author { login } state submittedAt commit { oid } } }
  comments(last: 50) { totalCount nodes { databaseId author { __typename login } } }
  reviewThreads(first: 100) { nodes { comments(first: 20) { totalCount nodes { databaseId pullRequestReview { databaseId } author { __typename login } } } } }
  commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes { __typename ... on CheckRun { name status conclusion } ... on StatusContext { context state } } } } } } }
}`

// The ref from a canonical https://github.com/owner/repo/pull/N address; null for anything else.
export function prRefOf(url: string): PrRef | null {
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d{1,9})$/.exec(url)
  if (match === null) return null
  const [, owner = "", repo = "", digits = ""] = match
  const number = Number(digits)
  return OWNER.test(owner) && REPO.test(repo) && number > 0 ? { owner, repo, number } : null
}

export function prsGraphqlArgs(refs: readonly PrRef[]): string[] {
  const declared = refs.map((_, n) => `$o${n}: String!, $r${n}: String!, $n${n}: Int!`).join(", ")
  const fields = refs.map((_, n) => `p${n}: repository(owner: $o${n}, name: $r${n}) { pullRequest(number: $n${n}) { ...F } }`).join("\n")
  const args = ["api", "graphql", "-f", `query=query(${declared}) {\n${fields}\n}\n${FIELDS}`]
  refs.forEach((ref, n) => args.push("-f", `o${n}=${ref.owner}`, "-f", `r${n}=${ref.repo}`, "-F", `n${n}=${ref.number}`))
  return args
}

// Names come from GitHub and end up in the lead's prompt: plain characters only, short.
function plain(value: unknown): string {
  return typeof value === "string" ? value.replace(/[^\w .\-/:()+#]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NAME) : ""
}

// A PR's title in any language, one line, for the page.
const titleOf = (value: unknown): string => (typeof value === "string" ? value.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, MAX_TITLE) : "")

export function checkOf(node: unknown): CheckInfo | null {
  if (!isRecord(node)) return null
  const isRun = node.__typename === "CheckRun"
  const name = plain(isRun ? node.name : node.context)
  if (name === "") return null
  const result = isRun ? (node.status === "COMPLETED" ? node.conclusion : node.status) : node.state
  const value = typeof result === "string" ? result : ""
  const verdict: CheckResult = FAILED.has(value) ? "fail" : PASSED.has(value) ? "pass" : "running"
  return { name, result: verdict }
}

function reviewOf(node: unknown): ReviewInfo | null {
  if (!isRecord(node) || !isRecord(node.author) || typeof node.author.login !== "string" || !LOGIN.test(node.author.login)) return null
  const oid = isRecord(node.commit) && typeof node.commit.oid === "string" && OID.test(node.commit.oid) ? node.commit.oid : ""
  return { author: node.author.login, state: typeof node.state === "string" ? node.state : "", commit: oid, at: typeof node.submittedAt === "string" ? node.submittedAt : "" }
}

const nodesOf = (value: unknown): unknown[] => (isRecord(value) && Array.isArray(value.nodes) ? value.nodes : [])
const countOf = (value: unknown): number => (isRecord(value) && typeof value.totalCount === "number" ? value.totalCount : 0)
const present = <T>(item: T | null): item is T => item !== null

// The login from `gh api user --jq .login`; null for anything else.
export function loginOfOutput(stdout: string): string | null {
  const login = stdout.trim()
  return LOGIN.test(login) ? login : null
}

// A bot account: type Bot, or a login ending in [bot].
const isBot = (author: Record<string, unknown>): boolean => author.__typename === "Bot" || (typeof author.login === "string" && author.login.endsWith("[bot]"))

// Which comments Got6's own agents posted, by "issuecomment-N", "discussion_rN" or "pullrequestreview-N".
export type PostedCheck = (ref: string) => boolean

const idOf = (value: unknown): number | null => (typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null)

// A comment Got6 posted: its own id, or (inline) the review it came in.
function postedByGot6(node: Record<string, unknown>, inline: boolean, posted: PostedCheck): boolean {
  const id = idOf(node.databaseId)
  if (id !== null && posted(`${inline ? "discussion_r" : "issuecomment-"}${id}`)) return true
  const review = inline && isRecord(node.pullRequestReview) ? idOf(node.pullRequestReview.databaseId) : null
  return review !== null && posted(`pullrequestreview-${review}`)
}

// How many of a comment list are not told: bots' and the ones Got6's agents posted. The owner posts from the same login
// as the agents, so the author alone never makes a comment quiet. Undefined when the list is cut short.
function quietIn(list: unknown, inline: boolean, posted: PostedCheck): number | undefined {
  const nodes = nodesOf(list)
  if (nodes.length < countOf(list)) return undefined
  return nodes.filter((node) => isRecord(node) && ((isRecord(node.author) && isBot(node.author)) || postedByGot6(node, inline, posted))).length
}

const NONE_POSTED: PostedCheck = () => false

export function snapshotOf(pr: unknown, posted: PostedCheck = NONE_POSTED): PrSnapshot | null {
  if (!isRecord(pr)) return null
  const state: PrState | null = pr.state === "OPEN" ? "open" : pr.state === "MERGED" ? "merged" : pr.state === "CLOSED" ? "closed" : null
  if (state === null) return null
  const text = (value: unknown): string => (typeof value === "string" ? value : "")
  const head = text(pr.headRefOid)
  const commit = nodesOf(pr.commits)[0]
  const contexts = isRecord(commit) && isRecord(commit.commit) && isRecord(commit.commit.statusCheckRollup) ? nodesOf(commit.commit.statusCheckRollup.contexts) : []
  const threads = nodesOf(pr.reviewThreads).map((thread) => (isRecord(thread) ? quietIn(thread.comments, true, posted) : 0))
  const quietInline = threads.some((count) => count === undefined) ? undefined : threads.reduce<number>((sum, count) => sum + (count ?? 0), 0)
  const quietComments = quietIn(pr.comments, false, posted)
  const title = titleOf(pr.title)
  return {
    ...(title === "" ? {} : { title }),
    state,
    draft: pr.isDraft === true,
    merge: text(pr.mergeStateStatus),
    review: text(pr.reviewDecision),
    head: OID.test(head) ? head : "",
    reviews: nodesOf(pr.latestReviews).map(reviewOf).filter(present),
    comments: countOf(pr.comments),
    inline: nodesOf(pr.reviewThreads).reduce<number>((sum, thread) => sum + (isRecord(thread) ? countOf(thread.comments) : 0), 0),
    checks: contexts.map(checkOf).filter(present),
    ...(quietComments === undefined ? {} : { quietComments }),
    ...(quietInline === undefined ? {} : { quietInline }),
  }
}

// One entry per asked PR, null for one GitHub could not give (a partial error keeps the rest); null when nothing usable came back.
export function parsePrsResponse(stdout: string, count: number, posted: PostedCheck = NONE_POSTED): (PrSnapshot | null)[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return null
  }
  if (!isRecord(parsed) || !isRecord(parsed.data)) return null
  const data = parsed.data
  return Array.from({ length: count }, (_, n) => {
    const repo = data[`p${n}`]
    return isRecord(repo) ? snapshotOf(repo.pullRequest, posted) : null
  })
}
