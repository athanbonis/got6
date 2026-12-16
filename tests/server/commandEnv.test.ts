import { expect, test } from "vitest"
import { commandEnv, QUIET_ENV } from "../../src/server/lead/commandEnv.js"

const parent = { PATH: "/usr/bin", HOME: "/home/x", GOT6_MCP_TOKEN: "t", GOT6_HOOK_HOME: "/d", got6_lower: "1", ANTHROPIC_API_KEY: "a", ANTHROPIC_AUTH_TOKEN: "b", OPENAI_API_KEY: "c", CODEX_API_KEY: "d", AWS_BEARER_TOKEN_BEDROCK: "e", GIT_ASKPASS: "/usr/bin/ksshaskpass", GH_TOKEN: "owner-gh", GIT_PAGER: "less", GH_PROMPT_DISABLED: "0", CARRY: "token-value-abcdefghij" }

test("no Got6 variables and no API provider keys reach the command", () => {
  const env = commandEnv(parent, [])
  for (const name of ["GOT6_MCP_TOKEN", "GOT6_HOOK_HOME", "got6_lower", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY", "CODEX_API_KEY", "AWS_BEARER_TOKEN_BEDROCK"]) expect(env, name).not.toHaveProperty(name)
})

test("the owner's own environment stays, including the account tokens gh and git use", () => {
  const env = commandEnv(parent, [])
  expect(env).toMatchObject({ PATH: "/usr/bin", HOME: "/home/x", GH_TOKEN: "owner-gh" })
})

test("a variable holding one of Got6's secrets is dropped whatever its name", () => {
  expect(commandEnv(parent, ["token-value-abcdefghij"])).not.toHaveProperty("CARRY")
})

test("nothing can wait for a person: no prompts, no pager, no editor; the quiet settings win over the owner's", () => {
  const env = commandEnv(parent, [])
  expect(env).toMatchObject({ GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", GH_PROMPT_DISABLED: "1", GIT_PAGER: "cat", GH_PAGER: "cat", PAGER: "cat" })
  for (const [name, value] of Object.entries(QUIET_ENV)) expect(env[name]).toBe(value)
})

test("a lower-case twin of a quiet setting does not stay beside it", () => {
  const env = commandEnv({ ...parent, git_terminal_prompt: "1", Gh_Pager: "less" }, [])
  expect(Object.keys(env).filter((name) => name.toUpperCase() === "GIT_TERMINAL_PROMPT")).toEqual(["GIT_TERMINAL_PROMPT"])
  expect(Object.keys(env).filter((name) => name.toUpperCase() === "GH_PAGER")).toEqual(["GH_PAGER"])
})
