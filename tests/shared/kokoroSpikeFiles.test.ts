import { expect, test } from "vitest"
import { SPIKE_FILES, spikeFileFor } from "../../scripts/kokoroSpike/spikeFiles.js"

test("spike files are pinned: commit URLs, sha256, size, safe paths", () => {
  for (const file of SPIKE_FILES) {
    expect(file.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(file.size).toBeGreaterThan(0)
    expect(file.url).toMatch(/\/(resolve\/[0-9a-f]{40}|hexgrad\/misaki\/[0-9a-f]{40})\//)
    expect(file.path.split("/").every((part) => /^[\w][\w.-]*$/.test(part))).toBe(true)
  }
  expect(new Set(SPIKE_FILES.map((file) => file.path)).size).toBe(SPIKE_FILES.length)
})

test("spikeFileFor serves exact entries only", () => {
  expect(spikeFileFor("misaki/us_gold.json")?.size).toBe(3000469)
  expect(spikeFileFor("misaki/../misaki/us_gold.json")).toBeNull()
  expect(spikeFileFor("misaki/")).toBeNull()
})
