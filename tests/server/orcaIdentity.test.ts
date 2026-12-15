import { expect, test } from "vitest"
import { findOrca, type OrcaIdentityDeps } from "../../src/server/repos/orcaIdentity.js"

// Built from github.com/stablyai/orca at commit 6466ef72a802a3c1856949bdb3c0a700eedb1ffa; no real orca is ever run.
const SCRIPT = "#!/usr/bin/env bash\nset -euo pipefail\nCLI=\"$RESOURCES_DIR/app.asar.unpacked/out/cli/index.js\"\n"
const HOME = "/home/ada"

// A fake disk: links map a path to its real path, files map a real path to its first text.
function disk(links: Record<string, string>, files: Record<string, string>, over: Partial<OrcaIdentityDeps> = {}): OrcaIdentityDeps {
  return {
    platform: "linux",
    home: HOME,
    env: { PATH: `/usr/bin:${HOME}/.local/bin` },
    realpath: async (file) => links[file] ?? (file in files ? file : null),
    head: async (file) => files[file] ?? null,
    exists: async (file) => file in files || Object.values(links).includes(file),
    ...over,
  }
}

test("linux: the GNOME screen reader alone is never run, and not mistaken for Orca", async () => {
  const deps = disk({}, { "/usr/bin/orca": "#!/bin/sh\nspeech\n", [`${HOME}/.local/share/orca/x`]: "" })
  expect(await findOrca(deps)).toEqual({ command: null, installed: false })
})

test("linux: both installed, a link to Stably's launcher is proven; only orca-ide is ever looked at", async () => {
  const seen: string[] = []
  const deps = disk({ [`${HOME}/.local/bin/orca-ide`]: "/opt/Orca/resources/bin/orca-ide" }, { "/usr/bin/orca": "#!/bin/sh\nspeech\n", "/opt/Orca/resources/bin/orca-ide": SCRIPT })
  const find = await findOrca({ ...deps, realpath: async (file) => (seen.push(file), deps.realpath(file)) })
  expect(find).toEqual({ command: "/opt/Orca/resources/bin/orca-ide", installed: true })
  expect(seen.every((file) => file.endsWith("/orca-ide"))).toBe(true)
})

test("linux: an AppImage's launcher in the cache is proven", async () => {
  const real = `${HOME}/.cache/orca/appimage/aa11/bb22/resources/bin/orca-ide`
  expect(await findOrca(disk({ [`${HOME}/.local/bin/orca-ide`]: real }, { [real]: SCRIPT }))).toEqual({ command: real, installed: true })
  const stable = `${HOME}/.cache/orca/appimage/launcher/orca-ide`
  expect(await findOrca(disk({ [`${HOME}/.local/bin/orca-ide`]: stable }, { [stable]: "#!/bin/sh\n# orca-appimage-stable-launcher\n" }))).toMatchObject({ command: stable })
})

test("linux: the Electron app behind /usr/bin/orca-ide, a link elsewhere, a script without the marker and an unknown binary are refused", async () => {
  expect((await findOrca(disk({ "/usr/bin/orca-ide": "/opt/Orca/orca-ide" }, { "/opt/Orca/orca-ide": "\u007fELF" }))).command).toBeNull()
  expect((await findOrca(disk({ [`${HOME}/.local/bin/orca-ide`]: "/tmp/evil/resources/bin/orca-ide" }, { "/tmp/evil/resources/bin/orca-ide": SCRIPT }))).command).toBeNull()
  expect((await findOrca(disk({ [`${HOME}/.local/bin/orca-ide`]: "/opt/Orca/resources/bin/orca-ide" }, { "/opt/Orca/resources/bin/orca-ide": "#!/bin/sh\necho hi\n" }))).command).toBeNull()
  expect((await findOrca(disk({}, { "/usr/bin/orca-ide": "#!/bin/sh\n" }))).command).toBeNull()
  expect((await findOrca(disk({}, { "/opt/Orca/resources/bin/orca-ide": "\u007fELF" }))).command).toBeNull()
})

test("linux: a relative PATH entry is ignored; an app or data folder alone only says installed", async () => {
  const link = { "bin/orca-ide": "/opt/Orca/resources/bin/orca-ide" }
  expect((await findOrca(disk(link, { "/opt/Orca/resources/bin/orca-ide": SCRIPT }, { env: { PATH: "bin" } }))).command).toBeNull()
  expect(await findOrca(disk({}, { [`${HOME}/.config/orca`]: "" }))).toEqual({ command: null, installed: true })
})

test("mac: the launcher inside an app with Stably's bundle id is proven; another app is not", async () => {
  const real = "/Applications/Orca.app/Contents/Resources/bin/orca"
  const files = { [real]: SCRIPT, "/Applications/Orca.app/Contents/Info.plist": "<string>com.stablyai.orca</string>" }
  const mac = (links: Record<string, string>, f: Record<string, string>) => disk(links, f, { platform: "darwin", env: { PATH: "/usr/bin" } })
  expect(await findOrca(mac({ "/usr/local/bin/orca": real }, files))).toEqual({ command: real, installed: true })
  expect((await findOrca(mac({ "/usr/local/bin/orca": real }, { ...files, "/Applications/Orca.app/Contents/Info.plist": "<string>com.other</string>" }))).command).toBeNull()
  expect(await findOrca(mac({}, {}))).toEqual({ command: null, installed: false })
})

test("windows and unknown systems: nothing is run", async () => {
  expect(await findOrca(disk({}, {}, { platform: "win32" }))).toEqual({ command: null, installed: false })
})
