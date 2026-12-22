import { afterEach, expect, test, vi } from "vitest"
import { createModelList } from "../../src/server/engine/modelList.js"
import { CLAUDE_MODELS_API, CLAUDE_MODELS_PAGE, idsFromModelsApi, idsFromModelsPage, loadClaudeModelIds, newestPerFamily, type ModelsFetch } from "../../src/server/engine/claude/claudeModels.js"
import { CLAUDE_FIXED_MODELS, claudeModelsFrom, claudePinned, modelLists, modelOption, savedRunArgs } from "../../src/server/engine/adapters.js"

const PAGE = [
  "| Feature | Claude Fable 5.2 | Claude Opus 5.6 | Claude Sonnet 5.6 | Claude Haiku 5.5 |",
  "| Claude API ID | `claude-fable-5-2` | `claude-opus-5-6` | `claude-sonnet-5-6` | `claude-haiku-5-5` |",
  "| Claude API alias | `claude-fable-5-2` | `claude-opus-5-6` | `claude-sonnet-5-6` | `claude-haiku-5-5` |",
  "| Amazon Bedrock ID | `global.anthropic.claude-fable-5-2` | `global.anthropic.claude-opus-5-6` | x | y |",
].join("\n")

function fakeFetch(answers: Record<string, { ok: boolean; text: string } | Error>): ModelsFetch & { calls: { url: string; headers: Record<string, string> }[] } {
  const calls: { url: string; headers: Record<string, string> }[] = []
  const doFetch = async (url: string, init: { headers: Record<string, string> }) => {
    calls.push({ url, headers: init.headers })
    const answer = answers[url]
    if (answer === undefined || answer instanceof Error) throw answer ?? new Error("no answer")
    return { ok: answer.ok, text: async () => answer.text }
  }
  return Object.assign(doFetch, { calls })
}

afterEach(() => vi.restoreAllMocks())

test("the models page gives the ids of its Claude API ID row only", () => {
  expect(idsFromModelsPage(PAGE)).toEqual(["claude-fable-5-2", "claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"])
  expect(idsFromModelsPage("# Models\nno table here")).toBeNull()
  expect(idsFromModelsPage("| Claude API ID | `gpt-9` |")).toBeNull()
})

test("a /v1/models answer gives its Claude ids", () => {
  expect(idsFromModelsApi(JSON.stringify({ data: [{ id: "claude-opus-5-6" }, { id: "claude-sonnet-4-5-20250929" }, { id: "not-claude" }, {}] }))).toEqual(["claude-opus-5-6", "claude-sonnet-4-5-20250929"])
  expect(idsFromModelsApi("not json")).toBeNull()
  expect(idsFromModelsApi(JSON.stringify({ models: [] }))).toBeNull()
})

test("newest per family: by version, dateless before dated, in the families' order", () => {
  const ids = ["claude-opus-5-5", "claude-opus-5-6-20261201", "claude-opus-5-6", "claude-sonnet-5", "claude-sonnet-4-6", "claude-haiku-4-5-20251001", "claude-mythos-5-2"]
  expect(newestPerFamily(ids, ["fable", "opus", "sonnet", "haiku"])).toEqual(["claude-opus-5-6", "claude-sonnet-5", "claude-haiku-4-5-20251001"])
})

test("the load reads the public page without a key, and never sends a key there", async () => {
  const doFetch = fakeFetch({ [CLAUDE_MODELS_PAGE]: { ok: true, text: PAGE } })
  expect(await loadClaudeModelIds({}, doFetch)).toContain("claude-opus-5-6")
  expect(doFetch.calls.map((call) => call.url)).toEqual([CLAUDE_MODELS_PAGE])
  expect(JSON.stringify(doFetch.calls)).not.toContain("x-api-key")
})

test("with an API key the load asks /v1/models first, and falls back to the page when it fails", async () => {
  const api = fakeFetch({ [CLAUDE_MODELS_API]: { ok: true, text: JSON.stringify({ data: [{ id: "claude-opus-5-6" }] }) } })
  expect(await loadClaudeModelIds({ ANTHROPIC_API_KEY: "k-1" }, api)).toEqual(["claude-opus-5-6"])
  expect(api.calls[0]?.headers["x-api-key"]).toBe("k-1")

  const refused = fakeFetch({ [CLAUDE_MODELS_API]: { ok: false, text: "" }, [CLAUDE_MODELS_PAGE]: { ok: true, text: PAGE } })
  expect(await loadClaudeModelIds({ ANTHROPIC_API_KEY: "k-1" }, refused)).toHaveLength(4)
  expect(refused.calls.map((call) => call.url)).toEqual([CLAUDE_MODELS_API, CLAUDE_MODELS_PAGE])

  // Another address: the key is not for api.anthropic.com.
  const other = fakeFetch({ [CLAUDE_MODELS_PAGE]: { ok: true, text: PAGE } })
  await loadClaudeModelIds({ ANTHROPIC_API_KEY: "k-1", ANTHROPIC_BASE_URL: "https://gateway.example" }, other)
  expect(other.calls.map((call) => call.url)).toEqual([CLAUDE_MODELS_PAGE])
})

test("the load gives null when nothing answers usefully", async () => {
  expect(await loadClaudeModelIds({}, fakeFetch({}))).toBeNull()
  expect(await loadClaudeModelIds({}, fakeFetch({ [CLAUDE_MODELS_PAGE]: { ok: false, text: PAGE } }))).toBeNull()
  expect(await loadClaudeModelIds({}, fakeFetch({ [CLAUDE_MODELS_PAGE]: { ok: true, text: "<html>moved</html>" } }))).toBeNull()
})

test("the cache: fixed list until started and loaded, then kept a day and refreshed in the background", async () => {
  let now = 0
  let answer: string[] | null = ["claude-opus-5-6"]
  const load = vi.fn(async () => answer)
  const list = createModelList({ fallback: ["claude-opus-5-5"], load, now: () => now, keepMs: 1000, retryMs: 100 })

  expect(list.ids()).toEqual(["claude-opus-5-5"])
  expect(load).not.toHaveBeenCalled()

  list.start()
  await list.refresh()
  expect(load).toHaveBeenCalledTimes(1)
  expect(list.ids()).toEqual(["claude-opus-5-6"])

  now = 999
  list.ids()
  expect(load).toHaveBeenCalledTimes(1)

  now = 1000
  answer = ["claude-opus-5-7"]
  expect(list.ids()).toEqual(["claude-opus-5-6"])
  await list.refresh()
  expect(list.ids()).toEqual(["claude-opus-5-7"])
})

test("the cache keeps the last good list when a load fails, and waits before trying again", async () => {
  let now = 0
  let fail = false
  const load = vi.fn(async () => {
    if (fail) throw new Error("offline")
    return ["claude-opus-5-6"]
  })
  const list = createModelList({ fallback: ["claude-opus-5-5"], load, now: () => now, keepMs: 1000, retryMs: 100 })
  list.start()
  await list.refresh()

  fail = true
  now = 1000
  list.ids()
  await list.refresh()
  expect(list.ids()).toEqual(["claude-opus-5-6"])
  const calls = load.mock.calls.length
  now = 1050
  list.ids()
  expect(load.mock.calls.length).toBe(calls)

  const empty = createModelList({ fallback: ["claude-opus-5-5"], load: async () => [], now: () => now })
  empty.start()
  await empty.refresh()
  expect(empty.ids()).toEqual(["claude-opus-5-5"])
})

test("only the aliases point at the newest of each family; an exact id stays pinned", () => {
  const models = claudeModelsFrom(["claude-fable-5-2", "claude-opus-5-5", "claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5", "claude-mythos-5-2"])
  expect(models.options).toEqual([
    { id: "claude-fable-5-2", label: "Fable 5.2" },
    { id: "claude-opus-5-6", label: "Opus 5.6" },
    { id: "claude-sonnet-5-6", label: "Sonnet 5.6" },
    { id: "claude-haiku-5-5", label: "Haiku 5.5" },
  ])
  expect(models.aliases).toEqual({ fable: "claude-fable-5-2", opus: "claude-opus-5-6", sonnet: "claude-sonnet-5-6", haiku: "claude-haiku-5-5" })
  expect(claudePinned("claude-opus-5-5")).toEqual({ id: "claude-opus-5-5", label: "Opus 5.5" })
  expect(claudePinned("claude-sonnet-4-5-20250929")).toEqual({ id: "claude-sonnet-4-5-20250929", label: "Sonnet 4.5" })
  expect(claudePinned("claude-sonnet-5-5[1m]")).toBeNull()
  expect(claudePinned("claude-mythos-5-2")).toBeNull()
  expect(claudePinned("gpt-6")).toBeNull()
})

test("without a start the adapter offers the fixed list and fetches nothing; saved exact ids pass through unchanged", () => {
  const spy = vi.spyOn(globalThis, "fetch")
  expect(modelLists().claude?.map((option) => option.id)).toEqual([...CLAUDE_FIXED_MODELS])
  expect(modelOption("claude", "opus")?.id).toBe("claude-opus-5-5")
  expect(modelOption("claude", "claude-opus-5-6")).toEqual({ id: "claude-opus-5-6", label: "Opus 5.6" })
  expect(modelOption("claude", "claude-opus-4-8")).toEqual({ id: "claude-opus-4-8", label: "Opus 4.8" })
  expect(savedRunArgs("claude", "claude-opus-4-8", null)).toEqual(["--model", "claude-opus-4-8"])
  expect(modelOption("claude", "claude-mythos-5-2")).toBeNull()
  expect(modelOption("claude", "anything --dangerous")).toBeNull()
  // An older full id is not an alias: on a provider it is still left out.
  expect(savedRunArgs("claude", "claude-opus-4-8", null, { id: "openrouter", modelSet: false })).toEqual([])
  expect(savedRunArgs("claude", "opus", null, { id: "openrouter", modelSet: false })).toEqual(["--model", "opus"])
  expect(spy).not.toHaveBeenCalled()
})
