import { describe, expect, test } from "vitest"
import { changelogSectionFor, gatherFacts, isPreviewVersion, isReleaseVersion, publishPlan, packageVersion, releaseNotes, releaseProblems, releaseSteps, type Command, testProblem, type ReleaseFacts, type Run, type TestRun } from "../../scripts/releaseLogic.js"

const SHA = "a".repeat(40)
const START = "gh workflow run test.yml --ref main -f all_systems=true"
const job = (os: string, conclusion = "success", status = "completed") => ({ name: `test (${os}-latest)`, status, conclusion })
const GREEN: TestRun = { id: 7, headSha: SHA, event: "workflow_dispatch", status: "completed", conclusion: "success", jobs: [job("ubuntu"), job("windows"), job("macos")] }

const GOOD: ReleaseFacts = { version: "v0.1.0", tagExistsLocal: false, tagExistsRemote: false, dirty: false, branch: "main", behind: 0, ahead: 0, changelog: "## v0.1.0 - 2026-12-05\n\n### New\n- One.\n", packageVersion: "0.1.0", sha: SHA, testRuns: [GREEN] }

test("version format", () => {
  expect(isReleaseVersion("v0.1.0")).toBe(true)
  for (const bad of ["0.1.0", "v1", "v1.2", "v1.2.3-rc1", "v1.2.3 ", ""]) expect(isReleaseVersion(bad)).toBe(false)
})

test("a clean main with a changelog section and matching package.json passes", () => {
  expect(releaseProblems(GOOD)).toEqual([])
})

test("each failed check is named", () => {
  expect(releaseProblems({ ...GOOD, tagExistsLocal: true })).toHaveLength(1)
  expect(releaseProblems({ ...GOOD, tagExistsRemote: true })).toHaveLength(1)
  expect(releaseProblems({ ...GOOD, dirty: true })).toHaveLength(1)
  expect(releaseProblems({ ...GOOD, branch: "dev" })).toHaveLength(1)
  expect(releaseProblems({ ...GOOD, behind: 2 })).toHaveLength(1)
  expect(releaseProblems({ ...GOOD, ahead: 1 })).toHaveLength(1)
  expect(releaseProblems({ ...GOOD, changelog: null })).toHaveLength(1)
  expect(releaseProblems({ ...GOOD, changelog: "## Unreleased\n- x" })).toHaveLength(1)
  expect(releaseProblems({ ...GOOD, packageVersion: "0.0.0" })).toHaveLength(1)
  expect(releaseProblems({ ...GOOD, packageVersion: null })).toHaveLength(1)
  expect(releaseProblems({ ...GOOD, version: "1.0" }).length).toBeGreaterThan(0)
})

test("steps use argument arrays and push only the tag", () => {
  const steps = releaseSteps("v0.1.0", "/tmp/n.md")
  expect(steps.map((step) => [step.cmd, step.args[0]])).toEqual([["git", "tag"], ["git", "push"], ["gh", "release"]])
  expect(steps[0]?.args).toEqual(["tag", "-a", "v0.1.0", "-m", "Got6 v0.1.0"])
  expect(steps[1]?.args).toEqual(["push", "origin", "refs/tags/v0.1.0"])
  expect(steps[2]?.args).toEqual(["release", "create", "v0.1.0", "--title", "Got6 v0.1.0", "--notes-file", "/tmp/n.md"])
})

const PREVIEW: ReleaseFacts = { ...GOOD, version: "v0.2.0-preview.1", changelog: "## Unreleased\n\n### New\n- One.\n\n## v0.1.0\n- Old.\n", packageVersion: "0.1.0" }

test("a preview build is of the next release, from the Unreleased section, as a GitHub prerelease", () => {
  expect(isPreviewVersion("v0.2.0-preview.1")).toBe(true)
  for (const bad of ["v0.2.0", "v0.2.0-preview.0", "v0.2.0-preview", "v0.2.0-beta.1", "0.2.0-preview.1"]) expect(isPreviewVersion(bad)).toBe(false)
  expect(changelogSectionFor("v0.2.0-preview.1")).toBe("Unreleased")
  expect(changelogSectionFor("v0.2.0")).toBe("v0.2.0")
  expect(releaseProblems(PREVIEW)).toEqual([])
  // Not after package.json's release, or nothing under Unreleased.
  expect(releaseProblems({ ...PREVIEW, version: "v0.1.0-preview.1" })).toHaveLength(1)
  expect(releaseProblems({ ...PREVIEW, packageVersion: null })).toHaveLength(1)
  expect(releaseProblems({ ...PREVIEW, changelog: "## v0.1.0\n- Old.\n" })).toHaveLength(1)
  expect(releaseSteps("v0.2.0-preview.1", "/tmp/n.md")[2]?.args.at(-1)).toBe("--prerelease")
  expect(releaseNotes("v0.2.0-preview.1", "- One.")).toContain("Settings > Update channel")
})

describe.each([["release", GOOD], ["preview", PREVIEW]])("the tests a %s needs", (_kind, facts) => {
  const refusal = (testRuns: TestRun[] | null): string => {
    const problems = releaseProblems({ ...facts, testRuns })
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain(SHA)
    expect(problems[0]).toContain(START)
    return problems[0] ?? ""
  }

  test("all three systems green on this commit passes", () => {
    expect(releaseProblems({ ...facts, testRuns: [GREEN] })).toEqual([])
  })

  test("a green run passes even when another run on the commit failed", () => {
    expect(releaseProblems({ ...facts, testRuns: [{ ...GREEN, id: 8, conclusion: "failure", jobs: [job("ubuntu"), job("windows", "failure"), job("macos")] }, GREEN] })).toEqual([])
  })

  test.each(["failure", "cancelled", "skipped", "timed_out", ""])("one job ending as %j is refused", (conclusion) => {
    expect(refusal([{ ...GREEN, conclusion: "failure", jobs: [job("ubuntu"), job("windows", conclusion), job("macos")] }])).toContain(`Run 7: Windows ${conclusion || "without a result"}.`)
  })

  test("one system missing is refused", () => {
    expect(refusal([{ ...GREEN, jobs: [job("ubuntu"), job("windows")] }])).toContain("Run 7: macOS missing.")
  })

  test("Linux only is refused, by hand or from a push", () => {
    const linux: TestRun = { ...GREEN, jobs: [job("ubuntu")] }
    expect(refusal([linux])).toContain("Run 7: Windows missing, macOS missing.")
    expect(refusal([{ ...linux, event: "push" }])).toContain("a push only tests Linux")
  })

  test("a run on another commit, or no run, is refused", () => {
    expect(refusal([{ ...GREEN, headSha: "b".repeat(40) }])).toContain("No run on all three systems")
    expect(refusal([])).toContain("No run on all three systems")
  })

  test("a run still going is refused, and says to wait first", () => {
    const text = refusal([{ ...GREEN, status: "in_progress", conclusion: "", jobs: [job("ubuntu"), job("windows", "", "in_progress"), job("macos")] }])
    expect(text).toContain("Run 7 is still running")
    expect(text.indexOf("gh run watch 7")).toBeLessThan(text.indexOf(START))
  })

  test("green jobs in a run that was cancelled are refused", () => {
    expect(refusal([{ ...GREEN, conclusion: "cancelled" }])).toContain("the run ended as cancelled")
  })

  test("GitHub not answering is refused", () => {
    expect(refusal(null)).toContain("GitHub could not be asked")
  })
})

test("an unknown commit is refused", () => {
  expect(testProblem(null, [GREEN])).toContain("could not be read")
})

test("test runs are read from gh for exactly HEAD; a failed or odd answer is unknown", async () => {
  const seen: string[] = []
  const gather = async (list: string, view: string, code = 0) => {
    const run: Run = async ({ cmd, args }) => {
      if (cmd === "git") return { code: 0, stdout: args.join(" ") === "rev-parse HEAD" ? `${SHA}\n` : "0\t0\n" }
      seen.push(args.join(" "))
      return { code, stdout: args[1] === "list" ? list : view }
    }
    return (await gatherFacts(run, "v0.1.0", null, null)).testRuns
  }
  const { id, jobs, ...rest } = GREEN
  const list = JSON.stringify([{ databaseId: id, ...rest }])
  const view = JSON.stringify({ jobs })
  expect(await gather(list, view)).toEqual([GREEN])
  expect(seen[0]).toContain(`--workflow test.yml --commit ${SHA} `)
  expect(seen[1]).toBe("run view 7 --json jobs")
  expect(await gather("[]", view)).toEqual([])
  expect(await gather(list, view, 1)).toBeNull()
  expect(await gather("not json", view)).toBeNull()
  expect(await gather(list, "{}")).toBeNull()
})

test("the publish plan: a release matches package.json under latest; a preview build takes the tag's version under preview", () => {
  expect(publishPlan("v0.1.0", false, "0.1.0")).toEqual({ ok: true, version: "0.1.0", npmTag: "latest" })
  expect(publishPlan("v0.2.0-preview.3", true, "0.1.0")).toEqual({ ok: true, version: "0.2.0-preview.3", npmTag: "preview" })
  expect(publishPlan("v0.1.0", false, "0.0.9").ok).toBe(false)
  expect(publishPlan("v0.1.0", true, "0.1.0").ok).toBe(false)
  expect(publishPlan("v0.2.0-preview.1", false, "0.1.0").ok).toBe(false)
  expect(publishPlan("v0.1.0-preview.1", true, "0.1.0").ok).toBe(false)
  expect(publishPlan("v0.2.0-rc.1", true, "0.1.0").ok).toBe(false)
})

test("package.json version is read", () => {
  expect(packageVersion('{\n  "name": "x",\n  "version": "0.0.0"\n}\n')).toBe("0.0.0")
})

test("facts come from fake git answers; an unreachable origin or failed count blocks", async () => {
  const seen: Command[] = []
  const run = (answers: Record<string, { code: number; stdout: string }>): Run => async (command) => {
    seen.push(command)
    return answers[command.args[0] ?? ""] ?? { code: 0, stdout: "" }
  }
  const facts = await gatherFacts(run({ "rev-parse": { code: 0, stdout: "main\n" }, "rev-list": { code: 0, stdout: "0\t0\n" } }), "v0.1.0", null, '{"version": "0.1.0"}')
  expect(facts).toMatchObject({ branch: "main", behind: 0, ahead: 0, dirty: false, tagExistsLocal: false, tagExistsRemote: false, packageVersion: "0.1.0" })
  expect(seen.every((command) => command.cmd === "git" && !command.args.includes("tag") || command.args.includes("--list"))).toBe(true)
  expect(facts).toMatchObject({ sha: null, testRuns: null })
  const offline = await gatherFacts(run({ "ls-remote": { code: 128, stdout: "" }, "rev-list": { code: 0, stdout: "1 2" } }), "v0.1.0", null, null)
  expect(offline).toMatchObject({ tagExistsRemote: true, behind: 1, ahead: 2, packageVersion: null })
  const failed = await gatherFacts(run({ "rev-list": { code: 128, stdout: "" } }), "v0.1.0", null, null)
  expect(failed).toMatchObject({ behind: 1, ahead: 1 })
})

test("release notes start with the npm install line for that version", () => {
  expect(releaseNotes("v0.5.3", "### Fixed\n\n- One.\n")).toBe("**Install or update:** `npm i -g @got6/cli@0.5.3` ([npm](https://www.npmjs.com/package/@got6/cli/v/0.5.3))\n\n### Fixed\n\n- One.")
  expect(releaseNotes("v0.5.3", "")).toBe("**Install or update:** `npm i -g @got6/cli@0.5.3` ([npm](https://www.npmjs.com/package/@got6/cli/v/0.5.3))")
})
