import { expect, test } from "vitest"
import { ARTIFACT_SERVER, CLAUDE_ARTIFACTS_MISSING_NOTE, claudeArtifactArgs, claudeArtifactsOffReason } from "../../src/server/engine/claude/claudeArtifacts.js"
import { CLAUDE_HEADLESS, claudeMergeArgs, parseClaudePermission, readClaudeLine } from "../../src/server/engine/claude/claudeHeadless.js"
import { createMemoryEngineEvents, type EngineEvent } from "../../src/server/engine/engineEvents.js"
import { createMemoryEngineSessions, createMemoryEngineSpaces, type EngineSession } from "../../src/server/engine/engineSessions.js"
import { newRunState, stepRun, type TokenSettings } from "../../src/server/engine/headless.js"
import type { OwnedProcess } from "../../src/server/engine/ownedProcess.js"
import { createProcessEngine } from "../../src/server/engine/processEngine.js"
import { artifactsOffNow } from "../../src/server/engine/artifactsSeen.js"
import { addArtifactLink, artifactChipLine, artifactLinksOf, artifactsStatusText, isArtifactUrl, recentArtifactLinks } from "../../src/shared/artifactLinks.js"

// Never a real claude: a fake process the engine writes to and reads from.
class FakeProcess implements OwnedProcess {
  written: string[] = []
  inputClosed = false
  private output: ((chunk: string) => void)[] = []
  private exit: ((code: number | null, error: string | null) => void)[] = []
  constructor(
    readonly command: string,
    readonly args: readonly string[],
    readonly env: Readonly<Record<string, string | undefined>> | undefined,
  ) {}
  write(text: string): boolean {
    if (this.inputClosed) return false
    this.written.push(text)
    return true
  }
  closeInput(): void {
    this.inputClosed = true
  }
  async kill(): Promise<void> {
    this.end(null, null)
  }
  killNow(): void {
    this.end(null, null)
  }
  onOutput(listener: (chunk: string) => void): void {
    this.output.push(listener)
  }
  onExit(listener: (code: number | null, error: string | null) => void): void {
    this.exit.push(listener)
  }
  emit(line: unknown): void {
    for (const listener of this.output) listener(`${JSON.stringify(line)}\n`)
  }
  end(code: number | null, error: string | null): void {
    this.inputClosed = true
    for (const listener of this.exit) listener(code, error)
  }
}

const URL_A = "https://claude.ai/artifact/0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b"
const AGENT: EngineSession = { paneId: "m1", tabId: "t1", workspaceId: "w1", spaceLabel: "Garden", name: "fixer", agentType: "claude", cwd: "/work/garden", sessionId: "s1" }
const LEAD: EngineSession = { ...AGENT, paneId: "m2", tabId: "t2", name: "lead", sessionId: "s2" }
// Blanks what could rule artifacts out on the machine running the tests.
const CLEAN_ENV = { ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "", ANTHROPIC_BASE_URL: "", CLAUDE_CODE_USE_BEDROCK: "", CLAUDE_CODE_USE_VERTEX: "", CLAUDE_CODE_USE_FOUNDRY: "", CLAUDE_CODE_DISABLE_ARTIFACT: "" }
const SETTINGS: TokenSettings = { subagentModel: "sonnet", helperCap: 3, cacheTtl: "1h", contextTokens: 200_000, agentArtifacts: true }

function engineWith(options: { settings?: TokenSettings; env?: Record<string, string>; provider?: boolean; readOnly?: boolean } = {}) {
  const procs: FakeProcess[] = []
  const pushed: EngineEvent[] = []
  const seen: [string, boolean][] = []
  const events = createMemoryEngineEvents()
  events.subscribe((event) => {
    pushed.push(event)
  })
  const engine = createProcessEngine({
    sessions: createMemoryEngineSessions(async () => undefined, [AGENT, LEAD]),
    spaces: createMemoryEngineSpaces(),
    events,
    spawn: (command, args, _cwd, env) => {
      const proc = new FakeProcess(command, args, env)
      procs.push(proc)
      return proc
    },
    headlessFor: () => CLAUDE_HEADLESS,
    leadOf: (paneId) => paneId === "m2",
    tokenSettingsOf: () => options.settings ?? SETTINGS,
    artifactsSeen: (kind, on) => seen.push([kind, on]),
    env: { ...CLEAN_ENV, ...options.env },
    ...(options.provider ? { providerOf: () => ({ ok: true as const, env: { ANTHROPIC_BASE_URL: "https://gateway.test" }, secret: null, label: "Gateway", provider: { id: "gw", modelSet: false } }) } : {}),
    ...(options.readOnly ? { jobLimitsOf: () => ({ mode: "ask" as const, readOnly: true }) } : {}),
  })
  return { engine, procs, pushed, seen }
}

const valueAfter = (args: readonly string[], flag: string): string => args[args.indexOf(flag) + 1] ?? ""

test("an agent run gets the env var, enableArtifact and only the artifacts server pre-allowed; no --tools and no --strict-mcp-config", async () => {
  const { engine, procs } = engineWith()
  expect(await engine.prompt("m1", "hi")).toMatchObject({ ok: true })
  const proc = procs[0]!
  expect(proc.env?.CLAUDE_CODE_ARTIFACT).toBe("1")
  expect(JSON.parse(valueAfter(proc.args, "--settings"))).toMatchObject({ enableArtifact: true })
  const allowed = valueAfter(proc.args, "--allowedTools").split(",")
  expect(allowed).toContain(`mcp__${ARTIFACT_SERVER}`)
  // No other claude.ai connector is pre-allowed.
  expect(allowed.filter((tool) => tool.startsWith("mcp__claude.ai") || tool.startsWith("mcp__claude_ai"))).toEqual([])
  // Merged into the run's own flags: one of each.
  expect(proc.args.filter((arg) => arg === "--settings")).toHaveLength(1)
  expect(proc.args.filter((arg) => arg === "--allowedTools")).toHaveLength(1)
  expect(proc.args).not.toContain("--tools")
  expect(proc.args).not.toContain("--strict-mcp-config")
})

test("the lead, a read-only job, the Settings switch off, an API provider and an API-key environment get no artifacts", async () => {
  const cases: { name: string; pane: string; options: Parameters<typeof engineWith>[0] }[] = [
    { name: "lead", pane: "m2", options: {} },
    { name: "read-only", pane: "m1", options: { readOnly: true } },
    { name: "switch off", pane: "m1", options: { settings: { ...SETTINGS, agentArtifacts: false } } },
    { name: "provider", pane: "m1", options: { provider: true } },
    { name: "api key", pane: "m1", options: { env: { ANTHROPIC_API_KEY: "sk-test" } } },
    { name: "disabled", pane: "m1", options: { env: { CLAUDE_CODE_DISABLE_ARTIFACT: "1" } } },
  ]
  for (const { name, pane, options } of cases) {
    const { engine, procs } = engineWith(options)
    expect(await engine.prompt(pane, "hi"), name).toMatchObject({ ok: true })
    const proc = procs[0]!
    expect(proc.env?.CLAUDE_CODE_ARTIFACT, name).toBeUndefined()
    expect(JSON.stringify(proc.args), name).not.toContain("enableArtifact")
    expect(JSON.stringify(proc.args), name).not.toContain(`mcp__${ARTIFACT_SERVER}`)
  }
})

test("a run without the artifacts server says why once per agent; a run with it says nothing", async () => {
  const { engine, procs, pushed, seen } = engineWith()
  await engine.prompt("m1", "hi")
  const init = (servers: unknown[]) => ({ type: "system", subtype: "init", session_id: "s1", model: "m", mcp_servers: servers })
  procs[0]!.emit(init([{ name: "claude.ai Slack", status: "connected" }]))
  const notes = () => pushed.filter((event) => event.kind === "note" && event.text === CLAUDE_ARTIFACTS_MISSING_NOTE)
  expect(notes()).toHaveLength(1)
  await engine.stopRun("m1")
  await engine.prompt("m1", "again")
  procs[1]!.emit(init([]))
  expect(notes()).toHaveLength(1)
  await engine.stopRun("m1")
  await engine.prompt("m1", "third")
  procs[2]!.emit(init([{ name: ARTIFACT_SERVER, status: "connected" }]))
  expect(seen).toEqual([["claude", false], ["claude", false], ["claude", true]])
})

test("a publish call's link rides on the turn's reply, and the next turn starts without it", async () => {
  const { engine, procs, pushed } = engineWith()
  await engine.prompt("m1", "make a page")
  const proc = procs[0]!
  proc.emit({ type: "system", subtype: "init", session_id: "s1", model: "m", mcp_servers: [{ name: ARTIFACT_SERVER, status: "connected" }] })
  proc.emit({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: "tu1", name: `mcp__${ARTIFACT_SERVER}__publish_files`, input: { title: "Garden plan", files: [{ as: "index.html", path: "/work/garden/plan.html" }] } }] } })
  proc.emit({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: "tu1", content: [{ type: "text", text: JSON.stringify({ url: URL_A, slug: "0f1e", version: 1, read: "owner" }) }] }] } })
  proc.emit({ type: "result", subtype: "success", uuid: "r1", session_id: "s1", is_error: false, result: "Created the page.", total_cost_usd: 0, usage: {}, modelUsage: {}, permission_denials: [] })
  const replies = pushed.filter((event): event is Extract<EngineEvent, { kind: "reply" }> => event.kind === "reply")
  expect(replies[0]?.artifacts).toEqual([{ url: URL_A, title: "Garden plan", verb: "created" }])
  await engine.prompt("m1", "thanks")
  proc.emit({ type: "result", subtype: "success", uuid: "r2", session_id: "s1", is_error: false, result: "Sure.", total_cost_usd: 0, usage: {}, modelUsage: {}, permission_denials: [] })
  const next = pushed.filter((event): event is Extract<EngineEvent, { kind: "reply" }> => event.kind === "reply")
  expect(next[1]?.artifacts).toBeUndefined()
})

test("publish results: version and call name say created or updated; errors, odd links and other tools give nothing", () => {
  const call = (id: string, name: string, input: Record<string, unknown>) => readClaudeLine(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input }] } }))
  const result = (id: string, content: unknown, isError = false) => readClaudeLine(JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }] } })).events.filter((event) => event.kind === "artifact")
  call("a", `mcp__${ARTIFACT_SERVER}__publish_version`, { slug: "x" })
  expect(result("a", JSON.stringify({ url: URL_A, title: "Plan", version: 3 }))).toEqual([{ kind: "artifact", link: { url: URL_A, title: "Plan", verb: "updated" } }])
  call("b", `mcp__${ARTIFACT_SERVER}__publish_files`, { slug: "x", title: "Plan" })
  expect(result("b", `Done. ${JSON.stringify({ url: URL_A })}`)).toEqual([{ kind: "artifact", link: { url: URL_A, title: "Plan", verb: "updated" } }])
  call("c", `mcp__${ARTIFACT_SERVER}__publish_files`, { title: "Plan" })
  expect(result("c", JSON.stringify({ url: URL_A }), true)).toEqual([])
  call("d", `mcp__${ARTIFACT_SERVER}__publish_files`, { title: "Plan" })
  expect(result("d", JSON.stringify({ url: "https://evil.test/artifact/x" }))).toEqual([])
  call("e", `mcp__${ARTIFACT_SERVER}__list_artifacts`, {})
  expect(result("e", JSON.stringify({ url: URL_A }))).toEqual([])
})

test("the start-up report says whether the artifacts server is there", () => {
  const init = (servers: unknown[]) => readClaudeLine(JSON.stringify({ type: "system", subtype: "init", session_id: "s1", model: "m", mcp_servers: servers })).events.filter((event) => event.kind === "artifactsServer")
  expect(init([{ name: ARTIFACT_SERVER, status: "connected" }])).toEqual([{ kind: "artifactsServer", on: true }])
  expect(init([{ name: ARTIFACT_SERVER, status: "pending" }])).toEqual([{ kind: "artifactsServer", on: true }])
  expect(init([{ name: ARTIFACT_SERVER, status: "failed" }])).toEqual([{ kind: "artifactsServer", on: false }])
  expect(init([])).toEqual([{ kind: "artifactsServer", on: false }])
})

test("delete_artifact goes to the owner as an ordinary ask, its title first", () => {
  const ask = parseClaudePermission({ tool_name: `mcp__${ARTIFACT_SERVER}__delete_artifact`, input: { slug: "0f1e", artifact_title: "Garden plan" } })
  expect(ask?.toolName).toBe(`mcp__${ARTIFACT_SERVER}__delete_artifact`)
  expect(ask?.description.startsWith("Garden plan")).toBe(true)
  expect(ask?.description).toContain("0f1e")
  expect(ask?.rule).toBeUndefined()
})

test("args, env and plain off reasons", () => {
  expect(claudeArtifactArgs()).toEqual(["--settings", '{"enableArtifact":true}', "--allowedTools", "mcp__claude-artifacts"])
  // Merged with the run's own settings and allow list into one flag each.
  const merged = claudeMergeArgs([...claudeArtifactArgs(), "--settings", '{"idleCompaction":false}', "--allowedTools", "mcp__got6__ask_owner"])
  expect(JSON.parse(valueAfter(merged, "--settings"))).toMatchObject({ enableArtifact: true, idleCompaction: false })
  expect(valueAfter(merged, "--allowedTools")).toBe("mcp__claude-artifacts,mcp__got6__ask_owner")
  expect(CLAUDE_HEADLESS.artifacts.env).toEqual({ CLAUDE_CODE_ARTIFACT: "1" })
  expect(claudeArtifactsOffReason({})).toBeNull()
  expect(claudeArtifactsOffReason({ ANTHROPIC_API_KEY: "" })).toBeNull()
  expect(claudeArtifactsOffReason({ CLAUDE_CODE_OAUTH_TOKEN: "x" })).toBeNull()
  expect(claudeArtifactsOffReason({ ANTHROPIC_API_KEY: "sk" })).toMatch(/API key.*claude\.ai login/)
  expect(claudeArtifactsOffReason({ ANTHROPIC_BASE_URL: "https://gw" })).toMatch(/gateway/)
  expect(claudeArtifactsOffReason({ CLAUDE_CODE_USE_BEDROCK: "1" })).toMatch(/cloud provider/)
  expect(claudeArtifactsOffReason({ CLAUDE_CODE_DISABLE_ARTIFACT: "1" })).toMatch(/CLAUDE_CODE_DISABLE_ARTIFACT/)
  expect(claudeArtifactsOffReason({ CLAUDE_CODE_DISABLE_ARTIFACT: "0" })).toBeNull()
  expect(artifactsOffNow(null, null, "missing")).toBeNull()
  expect(artifactsOffNow(null, true, "missing")).toBeNull()
  expect(artifactsOffNow(null, false, "missing")).toBe("missing")
  expect(artifactsOffNow("reason", true, "missing")).toBe("reason")
})

test("the run state keeps one link per artifact and created wins", () => {
  let state = newRunState("s1")
  state = stepRun(state, { kind: "artifact", link: { url: URL_A, title: "Plan", verb: "created" } }).state
  state = stepRun(state, { kind: "artifact", link: { url: URL_A, title: "Plan v2", verb: "updated" } }).state
  expect(state.artifacts).toEqual([{ url: URL_A, title: "Plan v2", verb: "created" }])
})

test("links: only claude.ai artifact pages, read back defensively, and the lead's status line", () => {
  expect(isArtifactUrl(URL_A)).toBe(true)
  expect(isArtifactUrl(`${URL_A}?x=1`)).toBe(false)
  expect(isArtifactUrl("http://claude.ai/artifact/abc")).toBe(false)
  expect(isArtifactUrl("https://claude.ai.evil.test/artifact/abc")).toBe(false)
  expect(artifactLinksOf([{ url: URL_A, title: " Plan\n", verb: "created" }, { url: "javascript:alert(1)", title: "x", verb: "created" }, { url: URL_A, verb: "published" }])).toEqual([{ url: URL_A, title: "Plan", verb: "created" }])
  const other = "https://claude.ai/artifact/abc"
  const links = recentArtifactLinks([{ artifacts: [{ url: URL_A, title: "Plan", verb: "created" }] }, {}, { artifacts: [{ url: other, title: "", verb: "updated" }] }])
  expect(links.map((link) => link.url)).toEqual([URL_A, other])
  expect(artifactsStatusText(links)).toBe(` · claude.ai artifacts (private until shared): Plan ${URL_A} (created); untitled ${other} (updated)`)
  expect(artifactsStatusText([])).toBe("")
  expect(addArtifactLink([], { url: other, title: "A", verb: "updated" })).toHaveLength(1)
  expect(artifactChipLine({ verb: "created" })).toBe("Created on claude.ai · private until shared")
  expect(artifactChipLine({ verb: "updated" })).not.toMatch(/publish/i)
})
