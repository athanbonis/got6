// One command for the whole video: web build, Chromium (first time), recording, music, edit.
import { spawnSync } from "node:child_process"
import { existsSync, readdirSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, "..")
const BROWSERS = path.join(HERE, ".browsers")

function run(command, args, options = {}) {
  console.log(`> ${command} ${args.join(" ")}`)
  const result = spawnSync(command, args, { stdio: "inherit", ...options })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

// The app's web build in the repo's dist/web, which the promo server serves.
run("pnpm build:web", [], { cwd: ROOT, shell: true })
// Playwright's own Chromium, downloaded once into promo/.browsers (nothing system-wide).
if (!existsSync(BROWSERS) || !readdirSync(BROWSERS).some((name) => name.startsWith("chromium"))) {
  run(process.execPath, [path.join(HERE, "node_modules", "playwright", "cli.js"), "install", "chromium"], { env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: BROWSERS } })
}
run(process.execPath, [path.join(HERE, "record.mjs")], { cwd: HERE })
// Stills for chat posts, on a fresh server (out/stills).
run(process.execPath, [path.join(HERE, "record.mjs"), "stills"], { cwd: HERE })
run(process.execPath, [path.join(HERE, "music.mjs")], { cwd: HERE })
run(process.execPath, [path.join(HERE, "edit.mjs")], { cwd: HERE })
