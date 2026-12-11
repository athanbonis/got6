// Writes misaki's US dictionaries (Apache-2.0, pinned commit, checked by sha256) compacted to one line each into
// web/public/voice/, which the build copies into the package. Run again only to move to a new misaki commit.
//   npx tsx scripts/misakiData.ts [folder with the original files, as scripts/kokoroSpike/download.ts leaves them]
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { SPIKE_FILES } from "./kokoroSpike/spikeFiles.js"

const out = fileURLToPath(new URL("../web/public/voice/", import.meta.url))
const folder = process.argv[2]
mkdirSync(out, { recursive: true })

for (const file of SPIKE_FILES.filter((entry) => entry.path.startsWith("misaki/"))) {
  const local = folder === undefined ? null : path.join(folder, ...file.path.split("/"))
  const body = local !== null && existsSync(local) ? readFileSync(local) : Buffer.from(await (await fetch(file.url)).arrayBuffer())
  if (body.length !== file.size || createHash("sha256").update(body).digest("hex") !== file.sha256) throw new Error(`${file.path}: size or sha256 does not match`)
  const compact = JSON.stringify(JSON.parse(body.toString("utf8")))
  const name = path.basename(file.path)
  await writeFile(path.join(out, name), compact)
  console.log(`${name}: ${Buffer.byteLength(compact)} bytes, sha256 ${createHash("sha256").update(compact).digest("hex")}`)
}
