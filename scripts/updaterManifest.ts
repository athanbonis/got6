import { isPreviewVersion, isReleaseVersion } from "./releaseLogic.js"

// The desktop app's latest.json (Tauri's static updater format) for one GitHub release: each platform's signed update
// bundle, by its file name, with the signature from its .sig file. The Desktop workflow attaches it to the release.

export interface SignedFile {
  name: string
  // The .sig file's text, as `tauri build` wrote it.
  signature: string
}

export interface UpdaterManifest {
  version: string
  notes: string
  pub_date: string
  platforms: Record<string, { signature: string; url: string }>
}

// The update bundle each platform installs. Names are Tauri's, as the workflow collects them.
export const UPDATE_BUNDLES: ReadonlyArray<readonly [platform: string, pattern: RegExp]> = [
  ["windows-x86_64", /_x64-setup\.exe$/],
  ["darwin-aarch64", /_aarch64\.app\.tar\.gz$/],
  ["linux-x86_64", /_amd64\.AppImage$/],
]

// RFC 3339 without milliseconds.
export function pubDate(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z")
}

// Null when the tag is not a release or preview build, or no platform has a signed bundle.
export function updaterManifest(input: { tag: string; repo: string; date: Date; files: readonly SignedFile[] }): UpdaterManifest | null {
  const { tag, repo, files } = input
  if (!isReleaseVersion(tag) && !isPreviewVersion(tag)) return null
  const platforms: UpdaterManifest["platforms"] = {}
  for (const [platform, pattern] of UPDATE_BUNDLES) {
    const file = files.find((candidate) => pattern.test(candidate.name) && candidate.signature.trim() !== "")
    if (file === undefined) continue
    platforms[platform] = { signature: file.signature.trim(), url: `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(file.name)}` }
  }
  if (Object.keys(platforms).length === 0) return null
  return { version: tag.slice(1), notes: `https://github.com/${repo}/releases/tag/${encodeURIComponent(tag)}`, pub_date: pubDate(input.date), platforms }
}
