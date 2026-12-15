import path from "node:path"

// Setup's "Your projects", from Orca (Stably's desktop app, not GNOME's screen reader). On Linux the screen reader is
// also called `orca` and starts talking when run, so Got6 never runs a bare `orca` there. It runs a command only after
// proving, without running anything, that it is Stably's launcher. Facts read from github.com/stablyai/orca at commit
// 6466ef72a802a3c1856949bdb3c0a700eedb1ffa:
//  - Linux names its command `orca-ide` (src/main/cli/packaged-assets/bundled-cli-launcher-path.ts:4), a link in
//    ~/.local/bin to resources/bin/orca-ide under /opt/Orca, /opt/orca-ide or /opt/orca (installation/cli-command-inspection.ts:18),
//    or, for an AppImage, under ~/.cache/orca/appimage (appimage/appimage-cache-layout.ts, appimage-stable-launcher.ts).
//    /usr/bin/orca-ide, if any, is the Electron app itself: running it with arguments could open the app, so it is refused.
//  - macOS names it `orca`, a link to <App>.app/Contents/Resources/bin/orca (bundled-cli-launcher-path.ts:10); the app's
//    bundle id is com.stablyai.orca (src/main/uninstall/orca-install-identity.ts:29).
//  - The launcher scripts run app.asar.unpacked/out/cli/index.js (checked back to v1.4.222); the AppImage stable launcher carries "# orca-appimage-stable-launcher".
//  - Windows is not supported here (Got6 reads POSIX folders only).

export interface OrcaIdentityDeps {
  platform: NodeJS.Platform
  home: string
  env: { PATH?: string | undefined; XDG_CACHE_HOME?: string | undefined; XDG_CONFIG_HOME?: string | undefined }
  // The real path of a file, links resolved; null when it is missing.
  realpath: (file: string) => Promise<string | null>
  // The first few KB of a regular file as text; null for anything else (or unreadable).
  head: (file: string) => Promise<string | null>
  exists: (file: string) => Promise<boolean>
}

export interface OrcaFind {
  // The launcher to run (its real path); null when none could be proven.
  command: string | null
  // Orca looks installed (or was once: its data folder stays after an uninstall) even though no command could be proven (so the owner may need to turn the command on).
  installed: boolean
}

const KEY = /^[A-Za-z0-9_-]+$/
const LINUX_APP_DIRS = ["/opt/Orca", "/opt/orca-ide", "/opt/orca"]
const MARKERS = ["app.asar.unpacked/out/cli/index.js", "# orca-appimage-stable-launcher"]

const absoluteDirs = (value: string | undefined): string[] => (value ?? "").split(":").filter((dir) => path.posix.isAbsolute(dir))

function linuxCacheRoot(deps: OrcaIdentityDeps): string {
  const xdg = deps.env.XDG_CACHE_HOME
  return path.posix.join(xdg !== undefined && path.posix.isAbsolute(xdg) ? xdg : path.posix.join(deps.home, ".cache"), "orca", "appimage")
}

// Where a real Linux launcher may live.
export function isLinuxLauncherPath(real: string, cacheRoot: string): boolean {
  if (LINUX_APP_DIRS.some((dir) => real === `${dir}/resources/bin/orca-ide`)) return true
  if (!real.startsWith(`${cacheRoot}/`)) return false
  const parts = real.slice(cacheRoot.length + 1).split("/")
  if (parts.length === 2) return parts[0] === "launcher" && parts[1] === "orca-ide"
  return parts.length === 5 && KEY.test(parts[0] ?? "") && KEY.test(parts[1] ?? "") && parts[2] === "resources" && parts[3] === "bin" && parts[4] === "orca-ide"
}

async function hasMarker(file: string, deps: OrcaIdentityDeps): Promise<boolean> {
  const text = await deps.head(file)
  return text !== null && text.startsWith("#!") && MARKERS.some((marker) => text.includes(marker))
}

async function linux(deps: OrcaIdentityDeps): Promise<OrcaFind> {
  const names = [...absoluteDirs(deps.env.PATH), path.posix.join(deps.home, ".local", "bin")].map((dir) => path.posix.join(dir, "orca-ide"))
  const cacheRoot = linuxCacheRoot(deps)
  for (const name of [...new Set(names)]) {
    const real = await deps.realpath(name)
    if (real !== null && isLinuxLauncherPath(real, cacheRoot) && (await hasMarker(real, deps))) return { command: real, installed: true }
  }
  const config = path.posix.join(deps.env.XDG_CONFIG_HOME !== undefined && path.posix.isAbsolute(deps.env.XDG_CONFIG_HOME) ? deps.env.XDG_CONFIG_HOME : path.posix.join(deps.home, ".config"), "orca")
  // Only for the hint line: nothing here is ever run.
  const seen = await Promise.all([...LINUX_APP_DIRS.map((dir) => `${dir}/orca-ide`), config].map((file) => deps.exists(file)))
  return { command: null, installed: seen.some(Boolean) }
}

const MAC_LAUNCHER = /^(.+\.app)\/Contents\/Resources\/bin\/orca$/

async function mac(deps: OrcaIdentityDeps): Promise<OrcaFind> {
  const names = [...absoluteDirs(deps.env.PATH), "/usr/local/bin", path.posix.join(deps.home, ".local", "bin")].map((dir) => path.posix.join(dir, "orca"))
  for (const name of [...new Set(names)]) {
    const real = await deps.realpath(name)
    const app = real === null ? null : MAC_LAUNCHER.exec(real)?.[1]
    if (real === null || app === undefined || app === null) continue
    const plist = await deps.head(`${app}/Contents/Info.plist`)
    if (plist !== null && plist.includes("<string>com.stablyai.orca</string>") && (await hasMarker(real, deps))) return { command: real, installed: true }
  }
  const apps = ["/Applications/Orca.app", path.posix.join(deps.home, "Applications", "Orca.app"), path.posix.join(deps.home, "Library", "Application Support", "orca")]
  return { command: null, installed: (await Promise.all(apps.map((file) => deps.exists(file)))).some(Boolean) }
}

// Finds Stably's Orca command without running anything.
export async function findOrca(deps: OrcaIdentityDeps): Promise<OrcaFind> {
  try {
    if (deps.platform === "linux") return await linux(deps)
    if (deps.platform === "darwin") return await mac(deps)
  } catch {
    // fall through: nothing proven
  }
  return { command: null, installed: false }
}
