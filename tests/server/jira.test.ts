import { readFile, stat } from "node:fs/promises"
import path from "node:path"
import Fastify, { type FastifyInstance } from "fastify"
import { afterEach, beforeEach, expect, test } from "vitest"
import { LEAD_HEADER } from "../../src/server/core/leadHeader.js"
import { createJiraClient, normalizeSite, type JiraFetch } from "../../src/server/connectors/jira/jiraClient.js"
import { jiraToolsNow, openJiraStore } from "../../src/server/connectors/jira/index.js"
import { registerJiraRoutes } from "../../src/server/connectors/jira/jiraRoutes.js"
import { MY_OPEN_JQL, jiraTools } from "../../src/server/connectors/jira/jiraTools.js"
import { adfToText } from "../../src/server/connectors/jira/jiraText.js"
import { AGENT_TOOL_NAMES, JIRA_TOOLS, PRE_ALLOWED_AGENT_TOOLS } from "../../src/server/engine/toolNames.js"
import { removeTempDir, tempDir } from "./tempDir.js"
import { openActivityLog } from "../../src/server/messages/activityLog.js"
import { createBugReports } from "../../src/server/core/bugReport.js"

const TOKEN = "ATATT-secret-token-123456"
const INPUT = { site: "https://team.atlassian.net/", email: "me@example.com", token: TOKEN }

let dir: string
let app: FastifyInstance
beforeEach(async () => {
  dir = await tempDir("got6-jira-")
})
afterEach(async () => {
  await app?.close()
  await removeTempDir(dir)
})

type Call = { url: string; headers: Record<string, string> }
function fakeJira(replies: Array<{ status: number; body: unknown }>): { fetch: JiraFetch; calls: Call[] } {
  const calls: Call[] = []
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, headers: init.headers })
      const next = replies.shift() ?? { status: 500, body: {} }
      return { status: next.status, text: async () => JSON.stringify(next.body) }
    },
  }
}
const creds = { site: "https://team.atlassian.net", email: "me@example.com", token: TOKEN }
const issue = (key: string, summary: string) => ({ key, fields: { summary, status: { name: "In Progress" }, assignee: { displayName: "Ada" }, updated: "2026-12-18T10:00:00.000+0000" } })
const adf = (text: string) => ({ type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text }] }] })

test("site addresses are normalized to https origins", () => {
  expect(normalizeSite("team.atlassian.net")).toBe("https://team.atlassian.net")
  expect(normalizeSite(" https://team.atlassian.net/jira ")).toBe("https://team.atlassian.net")
  expect(normalizeSite("http://team.atlassian.net")).toBeNull()
  expect(normalizeSite("https://u:p@team.atlassian.net")).toBeNull()
  expect(normalizeSite("")).toBeNull()
})

test("ADF is flattened to text", () => {
  const doc = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hi " }, { type: "mention", attrs: { text: "@Bo" } }] }, { type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "one" }] }] }] }] }
  expect(adfToText(doc)).toBe("Hi @Bo\n- one\n")
  expect(adfToText(null)).toBe("")
})

test("search sends a GET with basic auth and prints one line per issue", async () => {
  const jira = fakeJira([{ status: 200, body: { issues: [issue("ABC-1", "Fix login"), issue("ABC-2", "Docs")], isLast: true } }])
  const tools = jiraTools(createJiraClient(() => creds, jira.fetch))
  const search = tools.find((tool) => tool.name === "jira_search")!
  const out = await search.call({ jql: "project = ABC", limit: 100 })
  expect(out).toEqual({ text: "ABC-1 [In Progress] Fix login (Ada, 2026-12-18)\nABC-2 [In Progress] Docs (Ada, 2026-12-18)", isError: false })
  const url = new URL(jira.calls[0]!.url)
  expect(url.origin + url.pathname).toBe("https://team.atlassian.net/rest/api/3/search/jql")
  expect(url.searchParams.get("jql")).toBe("project = ABC")
  expect(url.searchParams.get("maxResults")).toBe("25")
  expect(jira.calls[0]!.headers.Authorization).toBe(`Basic ${Buffer.from(`me@example.com:${TOKEN}`).toString("base64")}`)
  expect(jira.calls[0]!.url).not.toContain(TOKEN)
})

test("my open issues uses the fixed JQL; bad input is refused without a call", async () => {
  const jira = fakeJira([{ status: 200, body: { issues: [] } }])
  const tools = jiraTools(createJiraClient(() => creds, jira.fetch))
  const mine = tools.find((tool) => tool.name === "jira_my_issues")!
  expect(await mine.call({})).toEqual({ text: "No issues found.", isError: false })
  expect(new URL(jira.calls[0]!.url).searchParams.get("jql")).toBe(MY_OPEN_JQL)
  expect(MY_OPEN_JQL).toContain("assignee = currentUser() AND statusCategory != Done")
  const get = tools.find((tool) => tool.name === "jira_issue")!
  expect((await get.call({ key: "../../x" })).isError).toBe(true)
  expect((await tools.find((tool) => tool.name === "jira_search")!.call({ jql: "" })).isError).toBe(true)
  expect((await mine.call({ limit: 0 })).isError).toBe(true)
  expect(jira.calls).toHaveLength(1)
})

test("get issue shows the description as text, cut when long", async () => {
  const long = "x".repeat(5000)
  const jira = fakeJira([{ status: 200, body: { key: "ABC-1", fields: { ...issue("ABC-1", "Fix").fields, issuetype: { name: "Bug" }, priority: { name: "High" }, labels: ["a"], description: adf(long) } } }])
  const out = await jiraTools(createJiraClient(() => creds, jira.fetch)).find((tool) => tool.name === "jira_issue")!.call({ key: "ABC-1" })
  expect(out.isError).toBe(false)
  expect(out.text).toContain("ABC-1 [In Progress] Fix (Ada, 2026-12-18)")
  expect(out.text).toContain("type: Bug; priority: High; labels: a")
  expect(out.text).toContain("[cut, 3000 more characters]")
  expect(out.text.length).toBeLessThan(2400)
})

test("comments are plain text, newest first as Jira sent them, with a count note", async () => {
  const jira = fakeJira([{ status: 200, body: { total: 7, comments: [{ author: { displayName: "Bo" }, created: "2026-12-17T09:00:00.000+0000", body: adf("Looks good") }] } }])
  const out = await jiraTools(createJiraClient(() => creds, jira.fetch)).find((tool) => tool.name === "jira_comments")!.call({ key: "ABC-1", limit: 1 })
  expect(out.text).toBe("Bo, 2026-12-17: Looks good\n(showing the newest 1 of 7)")
  expect(jira.calls[0]!.url).toContain("/rest/api/3/issue/ABC-1/comment?")
})

test("errors are short, never echo the body, and never hold the token", async () => {
  for (const status of [400, 401, 403, 404, 429, 500]) {
    const jira = fakeJira([{ status, body: { errorMessages: [`leak ${TOKEN}`] } }])
    const out = await jiraTools(createJiraClient(() => creds, jira.fetch)).find((tool) => tool.name === "jira_search")!.call({ jql: "x" })
    expect(out.isError).toBe(true)
    expect(out.text).not.toContain(TOKEN)
    expect(out.text.startsWith("error:")).toBe(true)
  }
  const down = createJiraClient(() => creds, async () => {
    throw new Error(`boom ${TOKEN}`)
  })
  const out = await jiraTools(down).find((tool) => tool.name === "jira_issue")!.call({ key: "ABC-1" })
  expect(out).toEqual({ text: "error: could not reach Jira", isError: true })
})

test("the tools are listed only while a token is set, and only read", async () => {
  const store = openJiraStore(dir)
  const jira = fakeJira([])
  expect(jiraToolsNow(store, jira.fetch)).toEqual([])
  expect(await store.set(INPUT)).toBe(true)
  const tools = jiraToolsNow(store, jira.fetch)
  expect(tools.map((tool) => tool.name).sort()).toEqual([...JIRA_TOOLS].sort())
  for (const name of JIRA_TOOLS) expect(PRE_ALLOWED_AGENT_TOOLS).toContain(name)
  for (const name of JIRA_TOOLS) expect(AGENT_TOOL_NAMES).toContain(name)
  await store.clear()
  expect(jiraToolsNow(store, jira.fetch)).toEqual([])
  expect(jira.calls).toHaveLength(0)
})

// Windows has no Unix file modes, so 0600 cannot be checked there.
test.skipIf(process.platform === "win32")("the sign-in is saved at mode 600, reloaded, and cleared", async () => {
  const store = openJiraStore(dir)
  await store.set(INPUT)
  const file = path.join(dir, "connector-secrets.json")
  expect((await stat(file)).mode & 0o777).toBe(0o600)
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ version: 1, jira: creds })
  expect(openJiraStore(dir).creds()).toEqual(creds)
  expect(store.status()).toEqual({ connected: true, site: "https://team.atlassian.net", email: "me@example.com", tokenEnding: "3456" })
  expect(JSON.stringify(store.status())).not.toContain(TOKEN)
  await store.clear()
  expect(openJiraStore(dir).creds()).toBeNull()
  expect(store.secretValues()).toContain(TOKEN)
})

test("a bad site, email or token saves nothing", async () => {
  const store = openJiraStore(dir)
  for (const bad of [{ ...INPUT, site: "http://x.atlassian.net" }, { ...INPUT, email: "nope" }, { ...INPUT, token: "short" }, null, "x"]) expect(await store.set(bad)).toBe(false)
  expect(store.creds()).toBeNull()
})

test("routes: status and delete never show the token; the lead cannot change it; a bad body is not echoed", async () => {
  const store = openJiraStore(dir)
  app = Fastify()
  registerJiraRoutes(app, store)
  await app.ready()
  expect((await app.inject({ method: "GET", url: "/api/connectors/jira" })).json()).toMatchObject({ connected: false })
  const saved = await app.inject({ method: "PUT", url: "/api/connectors/jira", payload: INPUT })
  expect(saved.statusCode).toBe(200)
  expect(saved.body).not.toContain(TOKEN)
  expect((await app.inject({ method: "GET", url: "/api/connectors/jira" })).body).not.toContain(TOKEN)
  expect((await app.inject({ method: "PUT", url: "/api/connectors/jira", payload: { ...INPUT, token: "xx" } })).statusCode).toBe(400)
  const malformed = await app.inject({ method: "PUT", url: "/api/connectors/jira", payload: `{"token":"${TOKEN}`, headers: { "content-type": "application/json" } })
  expect(malformed.statusCode).toBe(400)
  expect(malformed.body).not.toContain(TOKEN)
  expect((await app.inject({ method: "DELETE", url: "/api/connectors/jira", headers: { [LEAD_HEADER]: "1" } })).statusCode).toBe(403)
  expect(store.creds()).not.toBeNull()
  expect((await app.inject({ method: "DELETE", url: "/api/connectors/jira" })).statusCode).toBe(204)
  expect(store.creds()).toBeNull()
})

test("a pasted token never shows in an activity log line, even after it is cleared", async () => {
  const store = openJiraStore(dir)
  await store.set(INPUT)
  await store.clear()
  const log = openActivityLog({ dir, placeOf: async () => null, secrets: () => store.secretValues(), newId: () => "turn1" })
  log.record("pp-1", "C:/w", { kind: "result", toolUseId: "t1", output: `cat connector-secrets.json: ${TOKEN}`, error: false, helper: null })
  log.endTurn("pp-1", "C:/w")
  await log.idle()
  const raw = await readFile(path.join(dir, "activity", "pp-1.jsonl"), "utf8")
  expect(raw).toContain("connector-secrets.json")
  expect(raw).not.toContain(TOKEN)
})

test("a pasted token never shows in a bug-report draft", async () => {
  const store = openJiraStore(dir)
  await store.set(INPUT)
  const reports = createBugReports({ run: async () => ({ code: 0, stdout: "", stderr: "", missing: false }), version: () => "v1", channel: () => "stable", osText: () => "linux", repo: () => "", readLog: async () => `jira call failed with ${TOKEN}`, secrets: () => store.secretValues(), newId: () => "bug-1" })
  const draft = await reports.draft({ what: `Jira broke, token ${TOKEN}`, expected: `no ${TOKEN}` })
  expect(draft.report.body).toContain("jira call failed")
  expect(JSON.stringify(draft)).not.toContain(TOKEN)
})
