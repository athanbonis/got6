import { expect, test } from "vitest"
import { liveModelsOf, loadOpenRouterModels, OPENROUTER_MODELS_URL, OPENROUTER_USER_MODELS_URL } from "../../src/server/engine/claude/openRouterModels.js"
import type { ProbeFetch } from "../../src/server/settings/providerProbe.js"

const list = (ids: string[]) =>
  JSON.stringify({ data: ids.map((id) => ({ id, name: `${id} name`, pricing: { prompt: "0.000003", completion: "0.000015" } })) })

const body = (text: string) => new Response(text).body

// Answers by url; records what was asked with which headers.
function fakeFetch(answers: Record<string, { status: number; text: string } | "throw">) {
  const calls: [string, Record<string, string>, string][] = []
  const doFetch: ProbeFetch = async (url, init) => {
    calls.push([url, init.headers, init.redirect])
    const answer = answers[url]
    if (answer === undefined || answer === "throw") throw new Error("down")
    return { status: answer.status, body: body(answer.text) }
  }
  return { doFetch, calls }
}

test("a list answer gives ids, names and prices per million; bad items and shapes are left out", () => {
  const text = JSON.stringify({ data: [{ id: "openai/gpt-5", name: " GPT-5 ", pricing: { prompt: "0.00000125", completion: "0.00001" } }, { id: "bad id; rm" }, { id: "x-ai/grok-4" }, 7] })
  expect(liveModelsOf(text)).toEqual([
    { id: "openai/gpt-5", name: "GPT-5", inM: 1.25, outM: 10 },
    { id: "x-ai/grok-4", name: "x-ai/grok-4", inM: null, outM: null },
  ])
  expect(liveModelsOf("{}")).toBeNull()
  expect(liveModelsOf("not json")).toBeNull()
})

test("the key's own list greys out what it leaves out; the key goes only to that list, never with a redirect", async () => {
  const { doFetch, calls } = fakeFetch({ [OPENROUTER_MODELS_URL]: { status: 200, text: list(["a/one", "b/two"]) }, [OPENROUTER_USER_MODELS_URL]: { status: 200, text: list(["a/one"]) } })
  const models = await loadOpenRouterModels("sk-key", doFetch)
  expect(models?.map((model) => [model.id, model.usable, model.inM, model.outM])).toEqual([
    ["a/one", true, 3, 15],
    ["b/two", false, 3, 15],
  ])
  expect(calls.find(([url]) => url === OPENROUTER_MODELS_URL)?.[1].authorization).toBeUndefined()
  expect(calls.find(([url]) => url === OPENROUTER_USER_MODELS_URL)?.[1].authorization).toBe("Bearer sk-key")
  expect(calls.every(([, , redirect]) => redirect === "manual")).toBe(true)
})

test("an empty or unreadable key list, or no key, greys out nothing", async () => {
  for (const mine of [{ status: 200, text: list([]) }, { status: 401, text: "" }, "throw" as const]) {
    const { doFetch } = fakeFetch({ [OPENROUTER_MODELS_URL]: { status: 200, text: list(["a/one", "b/two"]) }, [OPENROUTER_USER_MODELS_URL]: mine })
    expect((await loadOpenRouterModels("sk-key", doFetch))?.every((model) => model.usable)).toBe(true)
  }
  const { doFetch, calls } = fakeFetch({ [OPENROUTER_MODELS_URL]: { status: 200, text: list(["a/one"]) } })
  expect((await loadOpenRouterModels(null, doFetch))?.[0]?.usable).toBe(true)
  expect(calls.map(([url]) => url)).toEqual([OPENROUTER_MODELS_URL])
})

test("no public list is null", async () => {
  const { doFetch } = fakeFetch({ [OPENROUTER_MODELS_URL]: { status: 500, text: "" } })
  expect(await loadOpenRouterModels("sk-key", doFetch)).toBeNull()
})
