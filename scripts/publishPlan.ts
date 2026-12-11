// The publish workflow's plan for a release tag (run with `pnpm exec tsx scripts/publishPlan.ts <tag> <prerelease>`).
// Prints version=… and tag=… lines for $GITHUB_OUTPUT, or the reason it must not publish (exit 1).
import { readFile } from "node:fs/promises"
import { packageVersion, publishPlan } from "./releaseLogic.js"

const [tag = "", prerelease = "false"] = process.argv.slice(2)
const packageJson = await readFile("package.json", "utf8").catch(() => null)
const plan = publishPlan(tag, prerelease === "true", packageJson === null ? null : packageVersion(packageJson))
if (plan.ok) {
  console.log(`version=${plan.version}`)
  console.log(`tag=${plan.npmTag}`)
} else {
  console.error(plan.error)
  process.exitCode = 1
}
