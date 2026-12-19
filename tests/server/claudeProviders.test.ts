import { expect, test } from "vitest"
import { checkEndpointUrl, checkEnvName, checkKeyValue, checkProviderConfig, EMPTY_PROVIDER, isProviderId, keyBinding, keyEnding, LOCAL_PLACEHOLDER_TOKEN, providerGaps, providerStartEnv, type ProviderConfig, type ProviderType } from "../../src/server/engine/claude/claudeProviders.js"
import { redactSecrets } from "../../src/server/core/redactText.js"

const KEY = "sk-test-0123456789abcdef"
const cfg = (patch: Partial<ProviderConfig>): ProviderConfig => ({ ...EMPTY_PROVIDER, enabled: true, ...patch })
const entry = (type: ProviderType, patch: Partial<ProviderConfig>, label = "Test API") => ({ label, type, config: cfg(patch) })

test("endpoint: https, or http only for 127.0.0.1 and localhost", () => {
  expect(checkEndpointUrl("https://gw.example.com/api/")).toBe("https://gw.example.com/api")
  expect(checkEndpointUrl("http://localhost:11434")).toBe("http://localhost:11434")
  expect(checkEndpointUrl("http://127.0.0.1:8080/x")).toBe("http://127.0.0.1:8080/x")
  expect(checkEndpointUrl("http://192.168.1.5:11434")).toBe("http://192.168.1.5:11434")
  expect(checkEndpointUrl("http://studio.local:1234")).toBe("http://studio.local:1234")
  expect(checkEndpointUrl("http://100.101.1.2:8080")).toBe("http://100.101.1.2:8080")
  for (const bad of ["http://gw.example.com", "http://localhost.evil.com", "http://8.8.8.8", "http://192.168.1.5.evil.com", "http://172.32.0.1", "ftp://x.com", "https://u:p@x.com", "https://x.com/?k=1", "https://x.com/#a", "nope", "", "https://"]) expect(checkEndpointUrl(bad)).toBeNull()
})

test("env var names are plain names", () => {
  expect(checkEnvName(" OPENROUTER_API_KEY ")).toBe("OPENROUTER_API_KEY")
  for (const bad of ["", "1ABC", "A B", "A=B", "sk-or-v1-abc", "A".repeat(65), "GOT6_SESSION_KEY", "got6_hook_token"]) expect(checkEnvName(bad)).toBeNull()
})

test("config: only known fields, each checked; a key value is never accepted as a name", () => {
  expect(checkProviderConfig({ enabled: true, keyEnv: "MY_KEY", baseUrl: "https://gw.example.com", model: "m-1", extra: "x" })).toEqual({ ...EMPTY_PROVIDER, enabled: true, keyEnv: "MY_KEY", baseUrl: "https://gw.example.com", model: "m-1" })
  expect(checkProviderConfig({ keyEnv: KEY })).toBeNull()
  expect(checkProviderConfig({ baseUrl: "http://gw.example.com" })).toBeNull()
  expect(checkProviderConfig({ region: "us-east-1", profile: "dev" })).toMatchObject({ region: "us-east-1", profile: "dev" })
  expect(checkProviderConfig({ region: "mars" })).toBeNull()
})

test("openrouter env: base url, bearer key, empty API key, no experimental betas", () => {
  const out = providerStartEnv(entry("openrouter", { keyEnv: "OR_KEY" }), { OR_KEY: KEY })
  expect(out).toEqual({ ok: true, secret: KEY, env: { ANTHROPIC_BASE_URL: "https://openrouter.ai/api", ANTHROPIC_AUTH_TOKEN: KEY, ANTHROPIC_API_KEY: "", CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: "1", CLAUDE_CODE_USE_BEDROCK: "" } })
})

test("a model pins every role", () => {
  const out = providerStartEnv(entry("openrouter", { keyEnv: "OR_KEY", model: "anthropic/claude-sonnet-4.6" }), { OR_KEY: KEY })
  expect(out.ok && out.env).toMatchObject({ ANTHROPIC_DEFAULT_OPUS_MODEL: "anthropic/claude-sonnet-4.6", ANTHROPIC_DEFAULT_SONNET_MODEL: "anthropic/claude-sonnet-4.6", ANTHROPIC_DEFAULT_HAIKU_MODEL: "anthropic/claude-sonnet-4.6", CLAUDE_CODE_SUBAGENT_MODEL: "anthropic/claude-sonnet-4.6" })
})

test("custom env: the owner's url, key as bearer, betas off", () => {
  const out = providerStartEnv(entry("anthropic-compatible", { keyEnv: "GW", baseUrl: "http://localhost:11434" }), { GW: "ollama-key" })
  expect(out).toMatchObject({ ok: true, env: { ANTHROPIC_BASE_URL: "http://localhost:11434", ANTHROPIC_AUTH_TOKEN: "ollama-key", ANTHROPIC_API_KEY: "", CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: "1" } })
})

test("bedrock env: switch, region, optional profile, optional bearer token", () => {
  const plain = providerStartEnv(entry("bedrock", { region: "us-east-1", profile: "dev" }), {})
  expect(plain).toEqual({ ok: true, secret: null, env: { CLAUDE_CODE_USE_BEDROCK: "1", AWS_REGION: "us-east-1", AWS_PROFILE: "dev", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "" } })
  const keyed = providerStartEnv(entry("bedrock", { region: "eu-west-1", keyEnv: "BR" }), { BR: KEY })
  expect(keyed).toMatchObject({ ok: true, secret: KEY, env: { AWS_BEARER_TOKEN_BEDROCK: KEY } })
})

test("refuses plainly, never with the key: off, no key name, empty variable, bad value, missing url or region", () => {
  const cases: [ProviderType, Partial<ProviderConfig>, Record<string, string | undefined>][] = [
    ["openrouter", { enabled: false, keyEnv: "K" }, { K: KEY }],
    ["openrouter", {}, { K: KEY }],
    ["openrouter", { keyEnv: "K" }, {}],
    ["openrouter", { keyEnv: "K" }, { K: "  " }],
    ["openrouter", { keyEnv: "K" }, { K: `${KEY}\nX-Evil: 1` }],
    ["anthropic-compatible", { keyEnv: "K" }, { K: KEY }],
    ["bedrock", {}, {}],
    ["bedrock", { region: "us-east-1", keyEnv: "K" }, {}],
  ]
  for (const [id, patch, env] of cases) {
    const out = providerStartEnv(entry(id, patch), env)
    expect(out.ok).toBe(false)
    expect(JSON.stringify(out)).not.toContain(KEY)
  }
})

test("redaction removes the key and bearer tokens from any text", () => {
  expect(redactSecrets(`401 for ${KEY} and again ${KEY}`, [KEY])).toBe("401 for [redacted] and again [redacted]")
  expect(redactSecrets("Authorization: Bearer abcdef1234567890xyz", [])).toBe("Authorization: Bearer [redacted]")
  expect(redactSecrets("nothing here", [KEY, ""])).toBe("nothing here")
  expect(redactSecrets("a.b+c-key", ["a.b+c-key"])).toBe("[redacted]")
})

test("the entry's own name is in a refused start", () => {
  expect(providerStartEnv({ label: "Your own API", type: "anthropic-compatible", config: EMPTY_PROVIDER }, {})).toMatchObject({ ok: false, note: expect.stringContaining("Your own API is off in Settings.") })
})

test("ids: a plain lowercase format, so old and generated ids both pass and nothing odd does", () => {
  for (const good of ["openrouter", "custom", "p-0123456789"]) expect(isProviderId(good)).toBe(true)
  for (const bad of ["", "-a", "A", "a b", "../x", "a".repeat(65), 5]) expect(isProviderId(bad)).toBe(false)
})

test("a pasted key: trimmed, 4 to 4096 characters, one line; its ending only when it is long enough", () => {
  expect(checkKeyValue("  sk-abc-1234  ")).toBe("sk-abc-1234")
  for (const bad of ["abc", "a b c d", "abcd\nefgh", "x".repeat(4097), "", 5, null]) expect(checkKeyValue(bad)).toBeNull()
  expect(keyEnding("sk-test-0123456789abcdef")).toBe("cdef")
  expect(keyEnding("shortkey12")).toBeNull()
})

test("a pasted key wins over the named variable and is the secret", () => {
  const out = providerStartEnv(entry("openrouter", { keyEnv: "OR_KEY" }), { OR_KEY: "from-the-env-1234" }, KEY)
  expect(out).toMatchObject({ ok: true, secret: KEY, env: { ANTHROPIC_AUTH_TOKEN: KEY } })
  expect(providerStartEnv(entry("openrouter", {}), {}, KEY)).toMatchObject({ ok: true, secret: KEY })
  expect(providerStartEnv(entry("openrouter", {}), {}, null)).toMatchObject({ ok: false, note: expect.stringContaining("Paste one in Settings") })
})

test("local: no key needed, a model is, and the placeholder token is not a secret", () => {
  const local = (patch: Partial<ProviderConfig>) => entry("local", { baseUrl: "http://127.0.0.1:11434", ...patch })
  const out = providerStartEnv(local({ model: "llama3" }), {})
  expect(out).toMatchObject({ ok: true, secret: null, env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:11434", ANTHROPIC_AUTH_TOKEN: LOCAL_PLACEHOLDER_TOKEN, ANTHROPIC_API_KEY: "", ANTHROPIC_DEFAULT_SONNET_MODEL: "llama3" } })
  expect(providerStartEnv(local({}), {})).toMatchObject({ ok: false, note: expect.stringContaining("needs a model") })
  expect(providerStartEnv(local({ model: "m", keyEnv: "EMPTY" }), {})).toMatchObject({ ok: false })
  expect(providerStartEnv(local({ model: "m" }), {}, KEY)).toMatchObject({ ok: true, secret: KEY, env: { ANTHROPIC_AUTH_TOKEN: KEY } })
})

test("what an entry still lacks is told from names, never from a key", () => {
  expect(providerGaps("local", cfg({}), false)).toEqual(["address", "model"])
  expect(providerGaps("local", cfg({ baseUrl: "http://127.0.0.1:1", model: "m" }), false)).toEqual([])
  expect(providerGaps("openrouter", cfg({}), false)).toEqual(["key"])
  expect(providerGaps("openrouter", cfg({}), true)).toEqual([])
  expect(providerGaps("bedrock", cfg({}), false)).toEqual([])
})

test("a key is bound to its type and address", () => {
  const base = { baseUrl: "http://127.0.0.1:11434", region: "" }
  expect(keyBinding("local", base)).toBe(keyBinding("local", { ...base }))
  expect(keyBinding("local", base)).not.toBe(keyBinding("local", { ...base, baseUrl: "http://127.0.0.1:1234" }))
  expect(keyBinding("local", base)).not.toBe(keyBinding("anthropic-compatible", base))
  expect(keyBinding("bedrock", { baseUrl: "", region: "us-east-1" })).not.toBe(keyBinding("bedrock", { baseUrl: "", region: "eu-west-1" }))
})
