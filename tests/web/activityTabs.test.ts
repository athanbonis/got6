import { expect, test } from "vitest"
import { ACTIVITY_TABS, tabName } from "../../web/src/activityTabs.js"

test("Activity has four tabs, Live first", () => {
  expect(ACTIVITY_TABS.map(([mode]) => mode)).toEqual(["live", "list", "usage", "jobs"])
})

test("tabName: only the Jobs tab counts missed runs", () => {
  expect(tabName("jobs", "Jobs", 0)).toBe("Jobs")
  expect(tabName("jobs", "Jobs", 1)).toBe("Jobs, 1 missed run")
  expect(tabName("jobs", "Jobs", 2)).toBe("Jobs, 2 missed runs")
  expect(tabName("usage", "Usage", 2)).toBe("Usage")
})
