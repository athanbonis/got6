import { expect, test } from "vitest"
import { isProvidersList, needsSetup, pickableProviders, providerErrorText, providerPatch } from "../../web/src/providersView.js"

const config = { enabled: true, keyEnv: "K", baseUrl: "", region: "", profile: "", model: "" }
const list = { providers: [{ id: "openrouter", label: "OpenRouter", config, keyPresent: true }, { id: "bedrock", label: "Amazon Bedrock", config: { ...config, enabled: false }, keyPresent: false }], kinds: ["claude"] }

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

test("a provider opens its set-up fields only when it is on and still lacks something", () => {
  const item = (id: string, config: object, keyPresent = false) => ({ id, label: id, keyPresent, config: { enabled: true, keyEnv: "", baseUrl: "", region: "", profile: "", model: "", ...config } })
  expect(needsSetup(item("openrouter", { enabled: false }))).toBe(false)
  expect(needsSetup(item("openrouter", {}))).toBe(true)
  expect(needsSetup(item("openrouter", { keyEnv: "KEY" }))).toBe(true)
  expect(needsSetup(item("openrouter", { keyEnv: "KEY" }, true))).toBe(false)
  expect(needsSetup(item("bedrock", {}))).toBe(false)
  expect(needsSetup(item("custom", { keyEnv: "KEY" }, true))).toBe(true)
  expect(needsSetup(item("custom", { keyEnv: "KEY", baseUrl: "https://api.example.com" }, true))).toBe(false)
})
