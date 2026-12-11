// The publish workflow's plan for a release tag (run with `pnpm exec tsx scripts/publishPlan.ts <tag> <prerelease>`).
// Writes version=… and tag=… to $GITHUB_OUTPUT (printed when not set), or says why it must not publish (exit 1).
// Not through stdout: pnpm exec can print its own lines there.
import { appendFile, readFile } from "node:fs/promises"
import { packageVersion, publishPlan } from "./releaseLogic.js"

const [tag = "", prerelease = "false"] = process.argv.slice(2)
const packageJson = await readFile("package.json", "utf8").catch(() => null)
const plan = publishPlan(tag, prerelease === "true", packageJson === null ? null : packageVersion(packageJson))
if (plan.ok) {
  const lines = `version=${plan.version}\ntag=${plan.npmTag}\n`
  const output = process.env.GITHUB_OUTPUT
  if (output !== undefined && output !== "") await appendFile(output, lines)
  console.log(lines.trimEnd())
} else {
  console.error(plan.error)
  process.exitCode = 1
}
