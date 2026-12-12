// The Desktop workflow's latest.json: `pnpm exec tsx scripts/writeUpdaterManifest.ts <folder> <tag>`, with
// GITHUB_REPOSITORY set. Reads the installers and their .sig files in the folder and writes <folder>/latest.json.
// Without signed bundles (no signing key in CI) it writes nothing and says so.
import { readdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { updaterManifest, type SignedFile } from "./updaterManifest.js"

const [folder = "", tag = ""] = process.argv.slice(2)
const repo = process.env.GITHUB_REPOSITORY ?? ""
if (folder === "" || tag === "" || repo === "") {
  console.error("Usage: GITHUB_REPOSITORY=owner/repo writeUpdaterManifest.ts <folder> <tag>")
  process.exit(1)
}
const names = await readdir(folder)
const files: SignedFile[] = []
for (const name of names) {
  if (name.endsWith(".sig") || !names.includes(`${name}.sig`)) continue
  files.push({ name, signature: await readFile(path.join(folder, `${name}.sig`), "utf8") })
}
const manifest = updaterManifest({ tag, repo, date: new Date(), files })
if (manifest === null) {
  console.log("No signed update bundles (the updater signing key is not set): no latest.json.")
} else {
  await writeFile(path.join(folder, "latest.json"), `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`latest.json for ${manifest.version}: ${Object.keys(manifest.platforms).join(", ")}`)
}
