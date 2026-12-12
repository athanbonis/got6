import { expect, test } from "vitest"
import { pubDate, updaterManifest } from "../../scripts/updaterManifest.js"

const date = new Date("2026-12-12T09:30:15.123Z")
const files = [
  { name: "Got6_0.7.0_x64-setup.exe", signature: "d2luZG93cw==\n" },
  { name: "Got6_0.7.0_aarch64.app.tar.gz", signature: "bWFj" },
  { name: "Got6_0.7.0_aarch64.dmg", signature: "bm90IGFuIHVwZGF0ZQ==" },
  { name: "Got6_0.7.0_amd64.AppImage", signature: "bGludXg=" },
  { name: "Got6_0.7.0_amd64.deb", signature: "ZGVi" },
]

test("latest.json names each platform's signed update bundle in that release", () => {
  expect(updaterManifest({ tag: "v0.7.0", repo: "athanbonis/got6", date, files })).toEqual({
    version: "0.7.0",
    notes: "https://github.com/athanbonis/got6/releases/tag/v0.7.0",
    pub_date: "2026-12-12T09:30:15Z",
    platforms: {
      "windows-x86_64": { signature: "d2luZG93cw==", url: "https://github.com/athanbonis/got6/releases/download/v0.7.0/Got6_0.7.0_x64-setup.exe" },
      "darwin-aarch64": { signature: "bWFj", url: "https://github.com/athanbonis/got6/releases/download/v0.7.0/Got6_0.7.0_aarch64.app.tar.gz" },
      "linux-x86_64": { signature: "bGludXg=", url: "https://github.com/athanbonis/got6/releases/download/v0.7.0/Got6_0.7.0_amd64.AppImage" },
    },
  })
})

test("a preview build gets one too, with its version from the tag", () => {
  const manifest = updaterManifest({ tag: "v0.7.0-preview.2", repo: "athanbonis/got6", date, files: [{ name: "Got6_0.7.0-preview.2_x64-setup.exe", signature: "c2ln" }] })
  expect(manifest?.version).toBe("0.7.0-preview.2")
  expect(manifest?.platforms).toEqual({ "windows-x86_64": { signature: "c2ln", url: "https://github.com/athanbonis/got6/releases/download/v0.7.0-preview.2/Got6_0.7.0-preview.2_x64-setup.exe" } })
})

test("no latest.json without signed bundles or for a tag that is not a release", () => {
  expect(updaterManifest({ tag: "v0.7.0", repo: "athanbonis/got6", date, files: [] })).toBeNull()
  expect(updaterManifest({ tag: "v0.7.0", repo: "athanbonis/got6", date, files: [{ name: "Got6_0.7.0_x64-setup.exe", signature: " \n" }] })).toBeNull()
  expect(updaterManifest({ tag: "v0.7.0-rc.1", repo: "athanbonis/got6", date, files })).toBeNull()
  expect(updaterManifest({ tag: "desktop-v1", repo: "athanbonis/got6", date, files })).toBeNull()
})

test("pub_date is RFC 3339 without milliseconds", () => {
  expect(pubDate(new Date("2027-01-02T03:04:05.678Z"))).toBe("2027-01-02T03:04:05Z")
})
