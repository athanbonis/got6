import { readFile } from "node:fs/promises"
import type { HostSetup } from "../../shared/phoneServe.js"

// Read-only facts for the device setup screen: the OS family and whether ufw is on. Reads two small
// world-readable files on Linux; runs no command and changes nothing.

export type ReadText = (file: string) => Promise<string>

const readText: ReadText = async (file) => (await readFile(file, "utf8")).slice(0, 16 * 1024)

// ID and ID_LIKE from /etc/os-release, e.g. Omarchy is ID=arch.
export function distroOf(osRelease: string): HostSetup["distro"] {
  const ids = osRelease
    .split("\n")
    .filter((line) => /^(ID|ID_LIKE)=/.test(line))
    .flatMap((line) => line.replace(/^[A-Z_]+=/, "").replace(/["']/g, "").toLowerCase().split(/\s+/))
  if (ids.includes("arch")) return "arch"
  if (ids.includes("debian") || ids.includes("ubuntu")) return "debian"
  if (ids.includes("fedora") || ids.includes("rhel")) return "fedora"
  return null
}

export function ufwEnabled(conf: string): boolean {
  return /^\s*ENABLED\s*=\s*["']?yes["']?\s*$/im.test(conf)
}

export async function readHostSetup(platform: string, read: ReadText = readText): Promise<HostSetup> {
  if (platform !== "linux") return { platform, distro: null, ufwOn: false }
  const [osRelease, ufw] = await Promise.all([read("/etc/os-release").catch(() => ""), read("/etc/ufw/ufw.conf").catch(() => "")])
  return { platform, distro: distroOf(osRelease), ufwOn: ufwEnabled(ufw) }
}
