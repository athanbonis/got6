import { expect, test } from "vitest"
import { distroOf, readHostSetup, ufwEnabled } from "../../src/server/phone/hostSetup.js"

// A fake file reader only: nothing on this machine is read.

test("the Linux family comes from ID and ID_LIKE", () => {
  expect(distroOf('NAME="Arch Linux"\nID=arch\n')).toBe("arch")
  expect(distroOf("ID=cachyos\nID_LIKE=arch\n")).toBe("arch")
  expect(distroOf('ID=pop\nID_LIKE="ubuntu debian"\n')).toBe("debian")
  expect(distroOf("ID=fedora\n")).toBe("fedora")
  expect(distroOf("ID=nixos\n")).toBeNull()
  expect(distroOf("")).toBeNull()
})

test("ufw counts as on only when its config says ENABLED=yes", () => {
  expect(ufwEnabled("# comment\nENABLED=yes\nLOGLEVEL=low\n")).toBe(true)
  expect(ufwEnabled('ENABLED="yes"')).toBe(true)
  expect(ufwEnabled("ENABLED=no\n")).toBe(false)
  expect(ufwEnabled("#ENABLED=yes\n")).toBe(false)
})

test("only Linux reads files, and a missing file is no firewall and no family", async () => {
  const read: string[] = []
  expect(await readHostSetup("darwin", async (file) => (read.push(file), ""))).toEqual({ platform: "darwin", distro: null, ufwOn: false })
  expect(read).toEqual([])
  expect(await readHostSetup("linux", async (file) => (file === "/etc/os-release" ? "ID=arch\n" : "ENABLED=yes\n"))).toEqual({ platform: "linux", distro: "arch", ufwOn: true })
  expect(await readHostSetup("linux", async () => Promise.reject(new Error("ENOENT")))).toEqual({ platform: "linux", distro: null, ufwOn: false })
})
