import { expect, it } from "vitest"
import { findNodeTool, type LaunchEnv } from "../../src/server/shell/programLaunch.js"
import { doneMessage } from "../../src/server/updates/update.js"

const NODE = "C:\\Program Files\\nodejs\\node.exe"
const NPM_CLI = "C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js"

function io(files: Record<string, string>, over: Partial<LaunchEnv> = {}): LaunchEnv {
  return { platform: "win32", env: { PATH: "" }, execPath: NODE, exists: (file) => file in files, readText: (file) => files[file] ?? "", ...over }
}

it("finds npm next to node when PATH has no Node folder", () => {
  expect(findNodeTool("npm", io({ [NPM_CLI]: "" }))).toEqual({ file: NODE, prefix: [NPM_CLI] })
})

it("falls back to an npm.cmd shim on PATH", () => {
  const shim = 'node "%dp0%\\node_modules\\npm\\bin\\npm-cli.js" %*'
  const files = { "D:\\tools\\npm.cmd": shim, "D:\\tools\\node_modules\\npm\\bin\\npm-cli.js": "" }
  expect(findNodeTool("npm", io(files, { env: { PATH: "C:\\x;D:\\tools" } }))).toEqual({ file: NODE, prefix: ["D:\\tools\\node_modules\\npm\\bin\\npm-cli.js"] })
})

it("reads Path when PATH is not set, and finds pnpm.exe", () => {
  expect(findNodeTool("pnpm", io({ "E:\\p\\pnpm.exe": "" }, { env: { Path: "E:\\p" } }))).toEqual({ file: "E:\\p\\pnpm.exe", prefix: [] })
})

it("says where it looked when npm is nowhere", () => {
  expect(findNodeTool("npm", io({}))).toEqual({ error: expect.stringContaining("Could not find npm") })
})

it("on Linux prefers the npm next to node, then PATH", () => {
  const base = { platform: "linux" as const, execPath: "/opt/node/bin/node" }
  expect(findNodeTool("npm", io({ "/opt/node/bin/npm": "" }, base))).toEqual({ file: "/opt/node/bin/npm", prefix: [] })
  expect(findNodeTool("npm", io({ "/usr/bin/npm": "" }, { ...base, env: { PATH: "/usr/bin" } }))).toEqual({ file: "/usr/bin/npm", prefix: [] })
})

it("says nothing about starting again when Got6 restarts itself", () => {
  expect(doneMessage("abc1234 Fix\n", true)).toBe("Updated to abc1234 Fix.")
})
