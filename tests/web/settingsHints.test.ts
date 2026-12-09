import { expect, test } from "vitest"
import { SETTING_GROUPS } from "../../web/src/settingsRows.js"

test("handover hint says Claude compacts about 33k below the threshold, not at 33k", () => {
  const rows = SETTING_GROUPS.flatMap((group) => group.rows)
  const row = rows.find((one) => "id" in one && one.id === "handoverTokens")
  expect(row?.note).toContain("about 33k below")
})
