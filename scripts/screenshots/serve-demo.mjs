// Runs the demo (fake engine, made-up data) from a checkout with isolated home folders.
// Usage: node serve-demo.mjs <checkout> <scratch-folder> [demo flags, e.g. --lead-empty --owner-filled]
// The checkout needs `pnpm install` and `pnpm build:web` (dist/web). The demo data is src/server/demo.ts.
import { spawn } from "node:child_process"
import { mkdirSync } from "node:fs"
import path from "node:path"

const [checkout, scratch, ...flags] = process.argv.slice(2)
const home = path.join(scratch, "home")
const got6Home = path.join(scratch, "got6home")
mkdirSync(home, { recursive: true })
mkdirSync(got6Home, { recursive: true })
const child = spawn("npx", ["tsx", "src/server/demo.ts", "--lead-desk", ...flags], {
  cwd: checkout,
  shell: true,
  stdio: "inherit",
  env: { ...process.env, USERPROFILE: home, HOME: home, GOT6_HOME: got6Home, GOT6_DEMO_PROVIDERS: got6Home },
})
child.on("exit", (code) => process.exit(code ?? 0))
