import { expect, test } from "vitest"
import { redactSecrets } from "../../src/server/messages/activityLog.js"
import { redactKeyShapes } from "../../src/server/core/keyShapes.js"

// Fake keys, built here so no real-looking key sits in the source.
const fill = (n: number): string => "x1".repeat(n).slice(0, n)
const GH = `ghp_${fill(36)}`
const PAT = `github_pat_${fill(40)}`
const SK = `sk-ant-${fill(40)}`
const SLACK = `xoxb-1234-${fill(20)}`
const AWS = "AKIAABCDEFGHIJKLMNOP"
const PEM = `-----BEGIN RSA PRIVATE KEY-----\n${fill(64)}\n${fill(20)}==\n-----END RSA PRIVATE KEY-----`

test("common key shapes are hidden", () => {
  expect(redactKeyShapes(`push with ${GH} now`)).toBe("push with [hidden] now")
  expect(redactKeyShapes(PAT)).toBe("[hidden]")
  expect(redactKeyShapes(`key ${SK}.`)).toBe("key [hidden].")
  expect(redactKeyShapes(SLACK)).toBe("[hidden]")
  expect(redactKeyShapes(`id ${AWS} ok`)).toBe("id [hidden] ok")
  expect(redactKeyShapes(`a\n${PEM}\nb`)).toBe("a\n-----BEGIN RSA PRIVATE KEY-----[hidden]-----END RSA PRIVATE KEY-----\nb")
})

test("password= and token= values are hidden, names kept", () => {
  expect(redactKeyShapes("db password=hunter2 here")).toBe("db password=[hidden] here")
  expect(redactKeyShapes("GITHUB_TOKEN=abc123 gh pr list")).toBe("GITHUB_TOKEN=[hidden] gh pr list")
  expect(redactKeyShapes("url?token=abc&x=1")).toBe("url?token=[hidden]&x=1")
  expect(redactKeyShapes(`api_key="abc def" next`)).toBe(`api_key="[hidden]" next`)
  expect(redactKeyShapes("secret = 'abc'")).toBe("secret = '[hidden]'")
})

test("ordinary text is left alone", () => {
  const plain = "Ask the reviewer about max_tokens: 4000, the risk-based plan and desk-sk-1. The token is fine; password: see the docs."
  expect(redactKeyShapes(plain)).toBe(plain)
})

test("a JSON line still parses after redaction", () => {
  const line = JSON.stringify({ input: `export TOKEN="abc"\n${PEM}\n${GH}`, other: "password=x" })
  const parsed: unknown = JSON.parse(redactKeyShapes(line))
  expect(parsed).toEqual({ input: `export TOKEN="[hidden]"\n-----BEGIN RSA PRIVATE KEY-----[hidden]-----END RSA PRIVATE KEY-----\n[hidden]`, other: "password=[hidden]" })
})

test("redactSecrets takes key shapes out too", () => {
  expect(redactSecrets(`run ${GH} with password=x`, [])).toBe("run [hidden] with password=[hidden]")
})
