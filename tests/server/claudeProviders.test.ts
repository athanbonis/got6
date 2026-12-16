import { expect, test } from "vitest"
import { checkEndpointUrl, checkEnvName, checkProviderConfig, EMPTY_PROVIDER, PROVIDER_LABELS, providerStartEnv, type ProviderConfig } from "../../src/server/engine/claude/claudeProviders.js"
import { redactSecrets } from "../../src/server/core/redactText.js"

const KEY = "sk-test-0123456789abcdef"
const cfg = (patch: Partial<ProviderConfig>): ProviderConfig => ({ ...EMPTY_PROVIDER, enabled: true, ...patch })

test("endpoint: https, or http only for 127.0.0.1 and localhost", () => {
  expect(checkEndpointUrl("https://gw.example.com/api/")).toBe("https://gw.example.com/api")
  expect(checkEndpointUrl("http://localhost:11434")).toBe("http://localhost:11434")
  expect(checkEndpointUrl("http://127.0.0.1:8080/x")).toBe("http://127.0.0.1:8080/x")
  for (const bad of ["http://gw.example.com", "http://localhost.evil.com", "ftp://x.com", "https://u:p@x.com", "https://x.com/?k=1", "https://x.com/#a", "nope", "", "https://"]) expect(checkEndpointUrl(bad)).toBeNull()
})

test("env var names are plain names", () => {
  expect(checkEnvName(" OPENROUTER_API_KEY ")).toBe("OPENROUTER_API_KEY")
  for (const bad of ["", "1ABC", "A B", "A=B", "sk-or-v1-abc", "A".repeat(65), "GOT6_SESSION_KEY", "got6_hook_token"]) expect(checkEnvName(bad)).toBeNull()
})

test("config: only known fields, each checked; a key value is never accepted as a name", () => {
  expect(checkProviderConfig("custom", { enabled: true, keyEnv: "MY_KEY", baseUrl: "https://gw.example.com", model: "m-1", extra: "x" })).toEqual({ ...EMPTY_PROVIDER, enabled: true, keyEnv: "MY_KEY", baseUrl: "https://gw.example.com", model: "m-1" })
  expect(checkProviderConfig("custom", { keyEnv: KEY })).toBeNull()
  expect(checkProviderConfig("custom", { baseUrl: "http://gw.example.com" })).toBeNull()
  expect(checkProviderConfig("bedrock", { region: "us-east-1", profile: "dev" })).toMatchObject({ region: "us-east-1", profile: "dev" })
  expect(checkProviderConfig("bedrock", { region: "mars" })).toBeNull()
})

test("openrouter env: base url, bearer key, empty API key, no experimental betas", () => {
  const out = providerStartEnv("openrouter", cfg({ keyEnv: "OR_KEY" }), { OR_KEY: KEY })
  expect(out).toEqual({ ok: true, secret: KEY, env: { ANTHROPIC_BASE_URL: "https://openrouter.ai/api", ANTHROPIC_AUTH_TOKEN: KEY, ANTHROPIC_API_KEY: "", CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: "1", CLAUDE_CODE_USE_BEDROCK: "" } })
})

test("a model pins every role", () => {
  const out = providerStartEnv("openrouter", cfg({ keyEnv: "OR_KEY", model: "anthropic/claude-sonnet-4.6" }), { OR_KEY: KEY })
  expect(out.ok && out.env).toMatchObject({ ANTHROPIC_DEFAULT_OPUS_MODEL: "anthropic/claude-sonnet-4.6", ANTHROPIC_DEFAULT_SONNET_MODEL: "anthropic/claude-sonnet-4.6", ANTHROPIC_DEFAULT_HAIKU_MODEL: "anthropic/claude-sonnet-4.6", CLAUDE_CODE_SUBAGENT_MODEL: "anthropic/claude-sonnet-4.6" })
})

test("custom env: the owner's url, key as bearer, betas off", () => {
  const out = providerStartEnv("custom", cfg({ keyEnv: "GW", baseUrl: "http://localhost:11434" }), { GW: "ollama-key" })
  expect(out).toMatchObject({ ok: true, env: { ANTHROPIC_BASE_URL: "http://localhost:11434", ANTHROPIC_AUTH_TOKEN: "ollama-key", ANTHROPIC_API_KEY: "", CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: "1" } })
})

test("bedrock env: switch, region, optional profile, optional bearer token", () => {
  const plain = providerStartEnv("bedrock", cfg({ region: "us-east-1", profile: "dev" }), {})
  expect(plain).toEqual({ ok: true, secret: null, env: { CLAUDE_CODE_USE_BEDROCK: "1", AWS_REGION: "us-east-1", AWS_PROFILE: "dev", ANTHROPIC_API_KEY: "", ANTHROPIC_AUTH_TOKEN: "" } })
  const keyed = providerStartEnv("bedrock", cfg({ region: "eu-west-1", keyEnv: "BR" }), { BR: KEY })
  expect(keyed).toMatchObject({ ok: true, secret: KEY, env: { AWS_BEARER_TOKEN_BEDROCK: KEY } })
})

test("refuses plainly, never with the key: off, no key name, empty variable, bad value, missing url or region", () => {
  const cases: [Parameters<typeof providerStartEnv>[0], Partial<ProviderConfig>, Record<string, string | undefined>][] = [
    ["openrouter", { enabled: false, keyEnv: "K" }, { K: KEY }],
    ["openrouter", {}, { K: KEY }],
    ["openrouter", { keyEnv: "K" }, {}],
    ["openrouter", { keyEnv: "K" }, { K: "  " }],
    ["openrouter", { keyEnv: "K" }, { K: `${KEY}\nX-Evil: 1` }],
    ["custom", { keyEnv: "K" }, { K: KEY }],
    ["bedrock", {}, {}],
    ["bedrock", { region: "us-east-1", keyEnv: "K" }, {}],
  ]
  for (const [id, patch, env] of cases) {
    const out = providerStartEnv(id, cfg(patch), env)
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

test("the owner's own address has one name, in Settings, Setup and a refused start", () => {
  expect(PROVIDER_LABELS.custom).toBe("Your own API")
  expect(providerStartEnv("custom", EMPTY_PROVIDER, {})).toMatchObject({ ok: false, note: expect.stringContaining("Your own API is off in Settings.") })
})
