import { readFileSync } from "node:fs"
import { expect, test } from "vitest"

const read = (path: string): string => readFileSync(new URL(`../../web/src/${path}`, import.meta.url), "utf8")

test("Settings › Lead has the lead's pause as one switch, on while paused", () => {
  const settings = read("SettingsPage.tsx")
  expect(settings).toContain('{active.def.id === "lead" && <LeadPauseRow />}')
  const row = read("LeadPauseSection.tsx")
  const body = row.slice(row.indexOf("export function LeadPauseRow"))
  expect(body).toContain('role="switch" aria-checked={pause.paused}')
  expect(body).toContain("onClick={pause.onToggle}")
  expect(body).toContain("pause.label === null) return null")
  expect(read("App.tsx")).toContain("paused: leadDeskView.paused")
})

test("the pause switch is the only new control: no pause button in the top bar or on Lead", () => {
  expect(read("TopBar.tsx")).not.toMatch(/pause/i)
  expect(read("LeadHomePane.tsx")).not.toContain("LeadPause")
})
