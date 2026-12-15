import { expect, test } from "vitest"
import { defaultPreviewHosts } from "../../src/server/previews/previewServer.js"
import { checkedConfig, deviceFrameSources, devicePreviewUrl, parseOrigin, previewFrameAncestors, previewHostAllowed } from "../../src/server/previews/devicePreviews.js"

test("the preview server uses one loopback host Got6 picks, no fallback list", () => {
  expect(defaultPreviewHosts("win32")).toEqual(["127.0.0.2"])
  expect(defaultPreviewHosts("linux")).toEqual(["127.0.0.2"])
  expect(defaultPreviewHosts("darwin")).toEqual(["127.0.0.1"])
})

const OWN = ["http://127.0.0.1:4517", "http://localhost:4517"]
const SET = { publicOrigin: "https://pc.example.ts.net:8443", frameAncestor: "https://pc.example.ts.net" }
const UNSET = { publicOrigin: null, frameAncestor: null }

test("an origin is an http(s) origin and nothing else", () => {
  expect(parseOrigin("https://pc.example.ts.net:8443")).toBe("https://pc.example.ts.net:8443")
  expect(parseOrigin("https://pc.example.ts.net/")).toBe("https://pc.example.ts.net")
  expect(parseOrigin("HTTPS://PC.example.ts.net")).toBe("https://pc.example.ts.net")
  for (const bad of ["https://pc.example.ts.net/p", "https://u:p@pc.example.ts.net", "https://pc.example.ts.net?x", "https://pc.example.ts.net#x", "javascript:alert(1)", "file:///etc", "pc.example.ts.net", "", 5, null]) {
    expect(parseOrigin(bad), String(bad)).toBeNull()
  }
  expect(checkedConfig({ publicOrigin: "https://x/y", frameAncestor: "nope" })).toEqual(UNSET)
})

test("unset: previews are framed by the app only, and a device gets none", () => {
  expect(previewFrameAncestors(OWN, UNSET, "http://192.168.1.5:4518")).toEqual(OWN)
  expect(deviceFrameSources(UNSET)).toEqual([])
  expect(devicePreviewUrl("http://127.0.0.2:5000/p/abc/a.html", UNSET)).toEqual({ ok: false, error: "on_pc" })
  expect(previewHostAllowed("pc.example.ts.net:8443", "127.0.0.2:5000", UNSET)).toBe(false)
})

test("set: device links use the public origin, and the device page may frame them", () => {
  expect(previewFrameAncestors(OWN, SET, "http://192.168.1.5:4518")).toEqual([...OWN, "http://192.168.1.5:4518", "https://pc.example.ts.net"])
  expect(previewFrameAncestors(OWN, { ...SET, frameAncestor: null }, null)).toEqual(OWN)
  expect(deviceFrameSources(SET)).toEqual(["https://pc.example.ts.net:8443"])
  expect(devicePreviewUrl("http://127.0.0.2:5000/p/abc/sub/a%20b.html", SET)).toEqual({ ok: true, url: "https://pc.example.ts.net:8443/p/abc/sub/a%20b.html" })
})

test("the preview listener answers its own Host and the public origin's, nothing else", () => {
  expect(previewHostAllowed("127.0.0.2:5000", "127.0.0.2:5000", UNSET)).toBe(true)
  expect(previewHostAllowed("pc.example.ts.net:8443", "127.0.0.2:5000", SET)).toBe(true)
  expect(previewHostAllowed("pc.example.ts.net", "127.0.0.2:5000", SET)).toBe(false)
  expect(previewHostAllowed("evil.example", "127.0.0.2:5000", SET)).toBe(false)
  expect(previewHostAllowed(undefined, "127.0.0.2:5000", SET)).toBe(false)
})

test("a public preview origin is https and never the device page's own origin", () => {
  // The page hides any other link, so the server never offers one.
  expect(checkedConfig({ publicOrigin: "http://pc.example.ts.net:8443", frameAncestor: null }).publicOrigin).toBeNull()
  expect(checkedConfig({ publicOrigin: "https://pc.example.ts.net", frameAncestor: "https://pc.example.ts.net" })).toEqual({ publicOrigin: null, frameAncestor: "https://pc.example.ts.net" })
  expect(checkedConfig({ publicOrigin: "https://pc.example.ts.net:8443", frameAncestor: "http://192.168.1.5:4518" })).toEqual({ publicOrigin: "https://pc.example.ts.net:8443", frameAncestor: "http://192.168.1.5:4518" })
  expect(devicePreviewUrl("http://127.0.0.2:5000/p/abc/a.html", { publicOrigin: "http://pc.example.ts.net", frameAncestor: null })).toEqual({ ok: false, error: "on_pc" })
})
