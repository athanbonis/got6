import { expect, test } from "vitest"
import { ADDABLE_TYPES, pickerOptions, LOCAL_HINTS, LOCAL_URL, changedFields, draftOf, fieldsFor, isProvidersList, keyLine, mergeDraft, needsSetup, newDraft, pickableProviders, providerErrorText, providerPatch, removeQuestion, takesKey, testAnswerOf, testBlocked, usedByText, type ProviderItem, type ProviderType, plainHttpWarning } from "../../web/src/providersView.js"

const config = { enabled: true, keyEnv: "K", baseUrl: "", region: "", profile: "", model: "" }
const used = { spaces: 0, agents: 0, lead: false }
const list = { providers: [{ id: "openrouter", label: "OpenRouter", shown: "OpenRouter", type: "openrouter" as const, config, keyPresent: true, keySet: false, keyEnding: null, usedBy: used }, { id: "bedrock", label: "Amazon Bedrock", shown: "Amazon Bedrock", type: "bedrock" as const, config: { ...config, enabled: false }, keyPresent: false, keySet: false, keyEnding: null, usedBy: used }], kinds: ["claude"] }

test("reads the server's list and refuses odd shapes", () => {
  expect(isProvidersList(list)).toBe(true)
  expect(isProvidersList({ providers: [{ id: "x" }], kinds: [] })).toBe(false)
  expect(isProvidersList(null)).toBe(false)
})

test("a picker lists only providers that are on, and only for kinds that can use them", () => {
  expect(pickableProviders(list, "claude").map((item) => item.id)).toEqual(["openrouter"])
  expect(pickableProviders(list, "codex")).toEqual([])
  expect(pickableProviders(null, "claude")).toEqual([])
})

test("the patch trims text and keeps only the fields given", () => {
  expect(providerPatch({ keyEnv: " OR_KEY ", model: "" })).toEqual({ keyEnv: "OR_KEY", model: "" })
  expect(providerPatch({ enabled: false })).toEqual({ enabled: false })
})

test("error texts are plain and have a fallback", () => {
  expect(providerErrorText("off")).toContain("Settings")
  expect(providerErrorText("zzz")).toContain("Something went wrong")
})

const item = (type: ProviderType, config: object = {}, over: Partial<ProviderItem> = {}): ProviderItem => ({ id: "p-1", label: "Mine", shown: "Mine", type, keyPresent: false, keySet: false, keyEnding: null, usedBy: used, ...over, config: { enabled: true, keyEnv: "", baseUrl: "", region: "", profile: "", model: "", ...config } })

test("a provider opens its set-up fields only when it is on and still lacks something", () => {
  expect(needsSetup(item("openrouter", { enabled: false }))).toBe(false)
  expect(needsSetup(item("openrouter"))).toBe(true)
  expect(needsSetup(item("openrouter", { keyEnv: "KEY" }))).toBe(true)
  expect(needsSetup(item("openrouter", { keyEnv: "KEY" }, { keyPresent: true }))).toBe(false)
  expect(needsSetup(item("openrouter", {}, { keySet: true }))).toBe(false)
  expect(needsSetup(item("bedrock", { region: "us-east-1" }))).toBe(false)
  expect(needsSetup(item("anthropic-compatible", { keyEnv: "KEY" }, { keyPresent: true }))).toBe(true)
  expect(needsSetup(item("anthropic-compatible", { baseUrl: "https://api.example.com" }, { keySet: true }))).toBe(false)
  expect(needsSetup(item("local", { baseUrl: LOCAL_URL }))).toBe(true)
  expect(needsSetup(item("local", { baseUrl: LOCAL_URL, model: "llama3" }))).toBe(false)
})

test("each type has its own boxes; a local one starts on Ollama's address and has hints", () => {
  expect(fieldsFor("local").map((field) => field.key)).toEqual(["label", "baseUrl", "model"])
  expect(fieldsFor("bedrock").map((field) => field.key)).toEqual(["label", "region", "profile", "model"])
  expect(takesKey("bedrock")).toBe(false)
  expect(takesKey("local")).toBe(true)
  expect(newDraft("local").baseUrl).toBe("http://127.0.0.1:11434")
  expect(newDraft("openrouter").baseUrl).toBe("")
  expect(LOCAL_HINTS.map((hint) => hint.name)).toEqual(["Ollama", "LM Studio", "llama.cpp server"])
})

test("a save sends only what changed, trimmed", () => {
  const saved = draftOf(item("local", { baseUrl: LOCAL_URL, model: "a" }))
  expect(changedFields(saved, { ...saved })).toBeNull()
  expect(changedFields(saved, { ...saved, model: " b " })).toEqual({ model: "b" })
  expect(changedFields(saved, { ...saved, label: "" })).toEqual({ label: "" })
})

test("a refresh moves the boxes nobody typed in, and keeps the ones being typed in", () => {
  const before = draftOf(item("local", { model: "a" }))
  const typed = { ...before, label: "Half typed" }
  const now = { ...before, model: "b", label: "Saved name" }
  expect(mergeDraft(before, typed, now)).toEqual({ ...before, model: "b", label: "Half typed" })
})

test("the key line says what is set, and shows at most the last 4", () => {
  expect(keyLine(item("openrouter", {}, { keySet: true, keyEnding: "1a2b" }))).toBe("Key set, ends in 1a2b.")
  expect(keyLine(item("openrouter", {}, { keySet: true }))).toBe("Key set.")
  expect(keyLine(item("local"))).toContain("No key needed")
  expect(keyLine(item("openrouter"))).toBe("No key yet.")
  expect(keyLine(item("openrouter", { keyEnv: "K" }))).toContain("empty or missing")
})

test("removing asks first and says who uses it", () => {
  expect(removeQuestion(item("openrouter"))).toBe("Remove Mine? Its saved key is deleted too.")
  expect(usedByText({ spaces: 2, agents: 1, lead: false })).toBe("2 projects and 1 agent use it")
  expect(usedByText({ spaces: 1, agents: 0, lead: false })).toBe("1 project uses it")
  expect(usedByText({ spaces: 0, agents: 0, lead: true })).toBe("the lead uses it")
  expect(removeQuestion(item("openrouter", {}, { usedBy: { spaces: 1, agents: 0, lead: false } }))).toContain("1 project uses it, and will refuse to start")
})

test("the picker shows the shown name, which tells two of one label apart", () => {
  const two = { providers: [item("openrouter", {}, { id: "a", shown: "Work" }), item("openrouter", {}, { id: "b", shown: "Work (2)" })], kinds: ["claude"] }
  expect(pickableProviders(two, "claude").map((one) => one.shown)).toEqual(["Work", "Work (2)"])
})

test("the test answer is read into one line and a few model names, never anything else", () => {
  expect(testAnswerOf({ ok: true, text: "Answers: 2 models listed.", count: 2, models: ["a", 5, "b"] })).toEqual({ ok: true, text: "Answers: 2 models listed.", models: ["a", "b"] })
  expect(testAnswerOf({ ok: false, text: "No answer within 5 seconds." })).toEqual({ ok: false, text: "No answer within 5 seconds.", models: [] })
  expect(testAnswerOf({ ok: true })).toBeNull()
})

test("a picker keeps a saved choice that is off or gone, named as such, never as the normal login", () => {
  const two = { providers: [item("openrouter", {}, { id: "a", shown: "Work" }), item("openrouter", { enabled: false }, { id: "b", shown: "Side" })], kinds: ["claude"] }
  expect(pickerOptions(two, null)).toEqual([{ id: "a", label: "Work" }])
  expect(pickerOptions(two, "a")).toEqual([{ id: "a", label: "Work" }])
  expect(pickerOptions(two, "b")).toEqual([{ id: "a", label: "Work" }, { id: "b", label: "Side (off)" }])
  expect(pickerOptions(two, "p-gone")).toEqual([{ id: "a", label: "Work" }, { id: "p-gone", label: "Removed API" }])
  expect(pickerOptions(null, "p-gone")).toEqual([{ id: "p-gone", label: "Removed API" }])
})

test("plain http warning: only with a key, only to another machine", () => {
  expect(plainHttpWarning("http://192.168.1.5:11434", true)).toMatch(/plain http/)
  expect(plainHttpWarning("http://192.168.1.5:11434", false)).toBeNull()
  expect(plainHttpWarning("http://127.0.0.1:11434", true)).toBeNull()
  expect(plainHttpWarning("https://gw.example.com", true)).toBeNull()
})

test("Test needs an address only for types that take one", () => {
  expect(testBlocked(item("openrouter"))).toBeNull()
  expect(testBlocked(item("anthropic-compatible"))).toBe("Add an address to test.")
  expect(testBlocked(item("anthropic-compatible", { baseUrl: "https://api.example.com" }))).toBeNull()
  expect(testBlocked(item("local"))).toBe("Add an address to test.")
  expect(testBlocked(item("local", { baseUrl: "http://localhost:11434" }))).toBeNull()
})

test("Bedrock is hidden until tested: not addable or pickable, but a saved one that is on stays chosen", () => {
  expect(ADDABLE_TYPES).not.toContain("bedrock")
  const on = { ...list, providers: list.providers.map((item) => ({ ...item, config: { ...item.config, enabled: true } })) }
  expect(pickableProviders(on, "claude").map((item) => item.id)).toEqual(["openrouter"])
  expect(pickerOptions(on, null).map((one) => one.id)).toEqual(["openrouter"])
  expect(pickerOptions(on, "bedrock")).toEqual([{ id: "openrouter", label: "OpenRouter" }, { id: "bedrock", label: "Amazon Bedrock" }])
})
