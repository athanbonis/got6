import { expect, test } from "vitest"
import { defaultPreviewHosts } from "../../src/server/previews/previewServer.js"

test("the preview server uses one loopback host Got6 picks, no fallback list", () => {
  expect(defaultPreviewHosts("win32")).toEqual(["127.0.0.2"])
  expect(defaultPreviewHosts("linux")).toEqual(["127.0.0.2"])
  expect(defaultPreviewHosts("darwin")).toEqual(["127.0.0.1"])
})
