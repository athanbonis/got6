import { expect, test } from "vitest"
import { readLeadShell, writeLeadShell } from "../../web/src/leadShellPref.js"
import { SETTING_DEFAULTS } from "../../src/shared/got6Settings.js"
import { BROWSER_PREF_IDS, SETTING_GROUPS } from "../../web/src/settingsRows.js"

function memory(): Pick<Storage, "getItem" | "setItem"> & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) }
}

test("new lead shell: off by default, everywhere", () => {
  expect(SETTING_DEFAULTS.leadShell).toBe(false)
  expect(readLeadShell(memory())).toBe(false)
  expect(readLeadShell(null)).toBe(false)
})

test("new lead shell: saved per browser and read back", () => {
  const store = memory()
  writeLeadShell(true, store)
  expect(readLeadShell(store)).toBe(true)
  writeLeadShell(false, store)
  expect(readLeadShell(store)).toBe(false)
})

test("new lead shell: blocked storage reads as off and does not throw", () => {
  const blocked = {
    getItem: () => {
      throw new Error("blocked")
    },
    setItem: () => {
      throw new Error("blocked")
    },
  }
  expect(readLeadShell(blocked)).toBe(false)
  expect(() => writeLeadShell(true, blocked)).not.toThrow()
})

test("new lead shell: a switch row in Settings, saved with the browser prefs", () => {
  expect(BROWSER_PREF_IDS).toContain("leadShell")
  const rows = SETTING_GROUPS.flatMap((group) => group.rows)
  const row = rows.find((r) => "id" in r && r.id === "leadShell")
  expect(row !== undefined && "kind" in row ? row.kind : null).toBe("switch")
})
