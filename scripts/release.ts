// pnpm release vX.Y.Z or vX.Y.Z-preview.N [--dry-run]. Needs the owner's OK and a green Test run on all three systems on this commit (see CONTRIBUTING.md).
import { spawn } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { changelogSectionText } from "../src/shared/changelog.js"
import { changelogSectionFor, describe, gatherFacts, releaseNotes, releaseProblems, releaseSteps, type Command, type Run, type RunResult } from "./releaseLogic.js"

const run: Run = (command: Command) =>
  new Promise<RunResult>((resolve) => {
    const child = spawn(command.cmd, command.args, { stdio: ["ignore", "pipe", "inherit"], shell: false })
    let stdout = ""
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString()
    })
    child.on("error", () => resolve({ code: 127, stdout }))
    child.on("close", (code) => resolve({ code: code ?? 1, stdout }))
  })

async function main(): Promise<number> {
  const args = process.argv.slice(2)
  const dry = args.includes("--dry-run")
  const version = args.find((arg) => !arg.startsWith("--")) ?? ""
  const changelog = await readFile("CHANGELOG.md", "utf8").catch(() => null)
  const packageJson = await readFile("package.json", "utf8").catch(() => null)
  const facts = await gatherFacts(run, version, changelog, packageJson)
  const problems = releaseProblems(facts)
  if (problems.length > 0) {
    console.error(["Not releasing:", ...problems.map((problem) => `- ${problem}`)].join("\n"))
    return 1
  }
  const notes = releaseNotes(version, changelogSectionText(changelog ?? "", changelogSectionFor(version)) ?? "")
  const dir = dry ? path.join(os.tmpdir(), "got6-release-notes") : await mkdtemp(path.join(os.tmpdir(), "got6-release-"))
  const notesFile = path.join(dir, "notes.md")
  const steps = releaseSteps(version, notesFile)
  if (dry) {
    console.log(`Dry run for ${version}. All checks passed. Nothing is changed.`)
    console.log(`write the release notes (npm install line, then the "${changelogSectionFor(version)}" section of CHANGELOG.md) to ${notesFile}:\n${notes}\n`)
    for (const step of steps) console.log(describe(step))
    return 0
  }
  try {
    await writeFile(notesFile, `${notes}\n`)
    for (const step of steps) {
      console.log(describe(step))
      const result = await run(step)
      if (result.code !== 0) {
        console.error(`Failed: ${describe(step)}`)
        return 1
      }
    }
    return 0
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

process.exitCode = await main()
