import { expect, test } from "vitest"
import { isMiseShim, miseNotInstalled, shimNotInstalled, type MiseDeps, type MiseResult } from "../../src/server/settings/miseShim.js"
import { runCheck } from "../../src/server/settings/setupChecks.js"

const NOT_INSTALLED: MiseResult = { code: 1, output: 'mise ERROR "codex" is not a mise bin. Perhaps you need to install it first.' }

function fakeMise(result: MiseResult | null, target: string | null = null): MiseDeps & { calls: { mise: string | null; args: string[] }[] } {
  const calls: { mise: string | null; args: string[] }[] = []
  return {
    calls,
    realpath: async () => target,
    run: async (mise, args) => {
      calls.push({ mise, args })
      return result
    },
  }
}

test("isMiseShim knows mise shims folders and links to mise", () => {
  expect(isMiseShim("/home/a/.local/share/mise/shims/codex", null)).toBe(true)
  expect(isMiseShim("C:\\Users\\a\\AppData\\Local\\mise\\shims\\codex.cmd", null)).toBe(true)
  expect(isMiseShim("/data/shims/codex", "/usr/local/bin/mise")).toBe(true)
  expect(isMiseShim("/data/shims/codex", "/opt/codex/bin/codex")).toBe(false)
  expect(isMiseShim("/usr/local/bin/codex", "/usr/local/bin/codex")).toBe(false)
})

test("miseNotInstalled needs a failed run and a not-installed answer", () => {
  expect(miseNotInstalled(NOT_INSTALLED)).toBe(true)
  expect(miseNotInstalled({ code: 1, output: "mise ERROR Config file is not trusted" })).toBe(false)
  expect(miseNotInstalled({ code: 0, output: "/home/a/.local/share/mise/installs/codex/bin/codex" })).toBe(false)
})

test("shimNotInstalled asks mise which, never the shim, and only for a shim", async () => {
  const shim = fakeMise(NOT_INSTALLED, "/usr/bin/mise")
  expect(await shimNotInstalled("codex", "/home/a/.local/share/mise/shims/codex", shim)).toBe(true)
  expect(shim.calls).toEqual([{ mise: "/usr/bin/mise", args: ["which", "codex"] }])

  const plain = fakeMise(NOT_INSTALLED)
  expect(await shimNotInstalled("codex", "/usr/local/bin/codex", plain)).toBe(false)
  expect(plain.calls).toEqual([])

  expect(await shimNotInstalled("codex", "/home/a/.local/share/mise/shims/codex", fakeMise(null))).toBe(false)
})

test("Setup says codex is not installed for a mise shim with no tool, not that it is not signed in", async () => {
  const mise = fakeMise(NOT_INSTALLED)
  const deps = {
    find: async (name: string) => `/home/a/.local/share/mise/shims/${name}`,
    gh: async () => ({ code: 0, stdout: "", stderr: "", missing: false }),
    codexSignedIn: async () => false,
    shimNotInstalled: (name: string, file: string) => shimNotInstalled(name, file, mise),
  }
  expect(await runCheck("codex", deps, "linux")).toMatchObject({ id: "codex", ok: true, text: expect.stringContaining("not installed"), command: "mise install" })

  const installed = { ...deps, shimNotInstalled: async () => false }
  expect(await runCheck("codex", installed, "linux")).toMatchObject({ ok: false, text: "codex is not signed in." })
})
