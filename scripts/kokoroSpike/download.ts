// Dev only (#20 phase 0): downloads the Kokoro spike files into a folder outside the repo and checks each one.
//   npx tsx scripts/kokoroSpike/download.ts <folder>
import { createHash } from "node:crypto"
import { createReadStream, existsSync, statSync } from "node:fs"
import { mkdir, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { SPIKE_FILES } from "./spikeFiles.js"

async function hashOf(file: string): Promise<string> {
  const hash = createHash("sha256")
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest("hex")
}

const folder = process.argv[2]
if (folder === undefined) {
  console.error("Usage: npx tsx scripts/kokoroSpike/download.ts <folder outside the repo>")
  process.exit(1)
}
const root = path.resolve(folder)
for (const file of SPIKE_FILES) {
  const target = path.join(root, ...file.path.split("/"))
  if (existsSync(target) && statSync(target).size === file.size && (await hashOf(target)) === file.sha256) {
    console.log(`ok     ${file.path}`)
    continue
  }
  console.log(`fetch  ${file.path} (${(file.size / 1e6).toFixed(1)} MB)`)
  const response = await fetch(file.url)
  if (!response.ok) throw new Error(`${file.url}: HTTP ${response.status}`)
  const body = Buffer.from(await response.arrayBuffer())
  const sha256 = createHash("sha256").update(body).digest("hex")
  if (body.length !== file.size || sha256 !== file.sha256) throw new Error(`${file.path}: size or sha256 does not match`)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(`${target}.part`, body)
  await rm(target, { force: true })
  await rename(`${target}.part`, target)
}
console.log(`Done: ${root}`)
