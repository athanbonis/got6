import { expect, test } from "vitest"
import { lowResourcesLine, realMachineLoad } from "../../src/server/usage/lowResources.js"

const GB = 1024 ** 3
const fine = { freeBytes: 8 * GB, totalBytes: 16 * GB, load1: 1, cores: 8 }

test("nothing is low: no line", () => {
  expect(lowResourcesLine(fine)).toBeNull()
})

test("free memory under 1.5 GB is low, with the figure", () => {
  expect(lowResourcesLine({ ...fine, freeBytes: 1.2 * GB })).toBe("Memory is low: 1.2 GB free. Fewer agents may run better.")
  expect(lowResourcesLine({ ...fine, freeBytes: 1.6 * GB })).toBeNull()
})

test("under 10% free is low on a big machine too", () => {
  expect(lowResourcesLine({ ...fine, totalBytes: 64 * GB, freeBytes: 5 * GB })).toContain("Memory is low: 5.0 GB free")
  expect(lowResourcesLine({ ...fine, totalBytes: 64 * GB, freeBytes: 7 * GB })).toBeNull()
})

test("load above the core count is busy; equal is not; no load figure is fine", () => {
  expect(lowResourcesLine({ ...fine, load1: 9 })).toContain("busy: load 9.0 on 8 cores")
  expect(lowResourcesLine({ ...fine, load1: 8 })).toBeNull()
  expect(lowResourcesLine({ ...fine, load1: 0, cores: 0 })).toBeNull()
})

test("memory wins when both are low", () => {
  expect(lowResourcesLine({ ...fine, freeBytes: GB, load1: 20 })).toContain("Memory is low")
})

test("the real reading has sane numbers", () => {
  const load = realMachineLoad()
  expect(load.totalBytes).toBeGreaterThan(0)
  expect(load.cores).toBeGreaterThan(0)
})
