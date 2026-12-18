import { describe, expect, it } from "vitest"
import { readdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { buildReport, bugRepoOf, createBugReports, createRateLimit, DEFAULT_BUG_REPO, fileIssue, lastLines, writeTempBody, LIMIT_MESSAGE, MANAGED_USER_MESSAGE, type TempBody } from "../../src/server/core/bugReport.js"
import { logFilePath, readFileEnd } from "../../src/server/core/errorLog.js"
import type { GhResult, GhRunner } from "../../src/server/core/gh.js"
import { tempDir } from "./tempDir.js"

const FAKE = "A1b2C3d4E5f6G7h8I9j0K1l2M3n4"
const FACTS = { version: "v0.3.2", channel: "stable", os: "win32 10.0", logTail: "" }
const ok = (stdout: string): GhResult => ({ code: 0, stdout, stderr: "", missing: false })
const fail = (stderr: string): GhResult => ({ code: 1, stdout: "", stderr, missing: false })
const URL = "https://github.com/athanbonis/got6/issues/7"

// A fake gh: records every call, never runs the real one.
function fakeGh(replies: GhResult[]): { run: GhRunner; calls: string[][] } {
  const calls: string[][] = []
  const queue = [...replies]
  return {
    calls,
    run: async (args) => {
      calls.push(args)
      return queue.shift() ?? fail("no reply")
    },
  }
}

const memoryTemp = (bodies: string[]) => async (body: string): Promise<TempBody> => {
  bodies.push(body)
  return { path: "/tmp/fake/body.md", remove: async () => undefined }
}

describe("buildReport", () => {
  it("has the fields, the facts and the log", () => {
    const report = buildReport({ what: "It crashed", expected: "It works" }, { ...FACTS, logTail: "line one\nline two" })
    expect(report.title).toBe("[app] It crashed")
    expect(report.body).toContain("### What happened\n\nIt crashed")
    expect(report.body).toContain("### What I expected\n\nIt works")
    expect(report.body).toContain("- Got6: v0.3.2")
    expect(report.body).toContain("- Update channel: stable")
    expect(report.body).toContain("- OS: win32 10.0")
    expect(report.body).toContain("line one\nline two")
  })

  it("redacts the owner's text, the title and the log", () => {
    const report = buildReport(
      { what: `Failed for jane@example.com with ghp_${FAKE}`, expected: "see C:\\Users\\jane\\x" },
      { ...FACTS, logTail: `open /home/jane/a password=pw\nAuthorization: Bearer abcdefgh12345678` },
    )
    const all = `${report.title}\n${report.body}`
    expect(all).not.toMatch(/jane|ghp_|pw\b|abcdefgh12345678/)
    expect(all).toContain("[email]")
    expect(all).toContain("~")
  })

  it("keeps only the last 30 log lines and cuts long lines", () => {
    const log = Array.from({ length: 50 }, (_, i) => `row ${i}`).join("\n")
    expect(lastLines(log).split("\n")).toHaveLength(30)
    expect(lastLines(log)).toContain("row 49")
    expect(lastLines(log)).not.toContain("row 19\n")
    expect(lastLines("x".repeat(1000)).length).toBeLessThan(400)
  })

  it("uses a longer fence than the log's backticks", () => {
    const report = buildReport({ what: "a", expected: "" }, { ...FACTS, logTail: "```\nboom\n```" })
    expect(report.body).toContain("````\n```\nboom\n```\n````")
  })

  it("says so when there is no log or expectation, and cuts a long title", () => {
    const report = buildReport({ what: "w".repeat(200), expected: " " }, FACTS)
    expect(report.body).toContain("(no log found)")
    expect(report.body).toContain("(not said)")
    expect(report.title.length).toBeLessThanOrEqual(90)
  })
})

describe("bugRepoOf", () => {
  it("accepts org/repo and falls back to the default", () => {
    expect(bugRepoOf("acme/tool")).toBe("acme/tool")
    expect(bugRepoOf("https://github.com/acme/tool")).toBe("acme/tool")
    expect(bugRepoOf("--evil")).toBe(DEFAULT_BUG_REPO)
    expect(bugRepoOf("a b/c")).toBe(DEFAULT_BUG_REPO)
    expect(bugRepoOf(undefined)).toBe(DEFAULT_BUG_REPO)
  })
})

describe("fileIssue", () => {
  const report = { title: "[app] t", body: "body" }

  it("files with the reporter's gh, as an argument array with labels", async () => {
    const gh = fakeGh([ok("Logged in"), ok(`${URL}\n`)])
    const bodies: string[] = []
    const result = await fileIssue(report, "athanbonis/got6", { run: gh.run, temp: memoryTemp(bodies) })
    expect(result).toEqual({ ok: true, url: URL, repo: "athanbonis/got6" })
    expect(gh.calls[0]).toEqual(["auth", "status"])
    expect(gh.calls[1]).toEqual(["issue", "create", "--repo", "athanbonis/got6", "--title", "[app] t", "--body-file", "/tmp/fake/body.md", "--label", "bug", "--label", "from-app"])
    expect(bodies).toEqual(["body"])
  })

  it("keeps a hostile title as one argument", async () => {
    const gh = fakeGh([ok(""), ok(URL)])
    await fileIssue({ title: "x; rm -rf / --label evil", body: "b" }, "a/b", { run: gh.run, temp: memoryTemp([]) })
    expect(gh.calls[1]?.[5]).toBe("x; rm -rf / --label evil")
  })

  it("retries without labels when they do not exist", async () => {
    const gh = fakeGh([ok(""), fail("could not add label: 'from-app' not found"), ok(URL)])
    const result = await fileIssue(report, "a/b", { run: gh.run, temp: memoryTemp([]) })
    expect(result.ok).toBe(true)
    expect(gh.calls).toHaveLength(3)
    expect(gh.calls[2]).not.toContain("--label")
  })

  it("does not retry other failures", async () => {
    const gh = fakeGh([ok(""), fail("HTTP 404: Not Found")])
    const result = await fileIssue(report, "a/b", { run: gh.run, temp: memoryTemp([]) })
    expect(result).toEqual({ ok: false, error: "failed", message: "HTTP 404: Not Found" })
    expect(gh.calls).toHaveLength(2)
  })

  it("says plainly when the GitHub account is an Enterprise Managed User", async () => {
    const gh = fakeGh([ok(""), fail("GraphQL: Unauthorized: As an Enterprise Managed User, you cannot access this content (createIssue)")])
    const result = await fileIssue(report, "a/b", { run: gh.run, temp: memoryTemp([]) })
    expect(result).toEqual({ ok: false, error: "failed", message: MANAGED_USER_MESSAGE })
    expect(MANAGED_USER_MESSAGE).toBe("Your GitHub account is managed by your company and can't post here. Copy the report and send it to the owner.")
  })

  it("says when gh is missing or not signed in, and files nothing", async () => {
    const missing = fakeGh([{ code: 1, stdout: "", stderr: "", missing: true }])
    expect(await fileIssue(report, "a/b", { run: missing.run, temp: memoryTemp([]) })).toMatchObject({ ok: false, error: "no_gh" })
    const out = fakeGh([fail("not logged in")])
    expect(await fileIssue(report, "a/b", { run: out.run, temp: memoryTemp([]) })).toMatchObject({ ok: false, error: "not_signed_in" })
    expect(missing.calls).toHaveLength(1)
    expect(out.calls).toHaveLength(1)
  })

  it("the real temp file holds the body and its folder is gone after remove", async () => {
    const temp = await writeTempBody("the body")
    expect(await readFile(temp.path, "utf8")).toBe("the body")
    await temp.remove()
    await expect(readFile(temp.path, "utf8")).rejects.toThrow()
    await expect(readdir(path.dirname(temp.path))).rejects.toThrow()
  })

  it("removes the temp file, also after a failure", async () => {
    let removed = 0
    const temp = async (): Promise<TempBody> => ({ path: "/t", remove: async () => void (removed += 1) })
    await fileIssue(report, "a/b", { run: fakeGh([ok(""), fail("boom")]).run, temp })
    await fileIssue(report, "a/b", { run: fakeGh([ok(""), ok(URL)]).run, temp })
    expect(removed).toBe(2)
  })

  it("redacts what gh printed on a failure", async () => {
    const gh = fakeGh([ok(""), fail(`bad token ghp_${FAKE}`)])
    const result = await fileIssue(report, "a/b", { run: gh.run, temp: memoryTemp([]) })
    expect(result.ok ? "" : result.message).not.toContain("ghp_")
  })
})

describe("createRateLimit", () => {
  it("allows a few per window, then again after it", () => {
    let now = 0
    const limit = createRateLimit(2, 1000, () => now)
    expect([limit.take(), limit.take(), limit.take()]).toEqual([true, true, false])
    now = 1001
    expect(limit.take()).toBe(true)
  })
})

describe("createBugReports", () => {
  const make = (replies: GhResult[], log = "") => {
    const gh = fakeGh(replies)
    const bodies: string[] = []
    const reports = createBugReports({ run: gh.run, version: () => "v1", channel: () => "stable", osText: () => "linux", repo: () => "acme/tool", readLog: async () => log, limit: createRateLimit(1, 1000, () => 0), temp: memoryTemp(bodies) })
    return { reports, gh, bodies }
  }

  it("previews and files the same redacted text, to the set repo", async () => {
    const { reports, gh, bodies } = make([ok(""), ok(URL)], `err for jane@example.com`)
    const preview = await reports.preview({ what: "x", expected: "" })
    const done = await reports.file({ what: "x", expected: "" })
    expect(done.ok).toBe(true)
    expect(bodies[0]).toBe(preview.body)
    expect(bodies[0]).not.toContain("jane@")
    expect(gh.calls[1]).toContain("acme/tool")
  })

  it("refuses past the limit without calling gh", async () => {
    const { reports, gh } = make([ok(""), ok(URL)])
    await reports.file({ what: "x", expected: "" })
    const second = await reports.file({ what: "x", expected: "" })
    expect(second).toEqual({ ok: false, error: "limit", message: LIMIT_MESSAGE })
    expect(gh.calls).toHaveLength(2)
  })

  it("a draft files nothing until fileDraft, and only once", async () => {
    const { reports, gh } = make([ok(""), ok(URL)])
    const draft = await reports.draft({ what: "x", expected: "y" })
    expect(gh.calls).toHaveLength(0)
    expect((await reports.fileDraft(draft.id))?.ok).toBe(true)
    expect(await reports.fileDraft(draft.id)).toBeNull()
    expect(await reports.fileDraft("nope")).toBeNull()
  })

  it("keeps a draft when filing failed", async () => {
    const { reports } = make([{ code: 1, stdout: "", stderr: "", missing: true }])
    const draft = await reports.draft({ what: "x", expected: "" })
    expect((await reports.fileDraft(draft.id))?.ok).toBe(false)
  })

  it("builds a report even when the log cannot be read", async () => {
    const gh = fakeGh([])
    const reports = createBugReports({ run: gh.run, version: () => "v1", channel: () => "stable", osText: () => "linux", repo: () => "", readLog: async () => Promise.reject(new Error("no")) })
    expect((await reports.preview({ what: "x", expected: "" })).body).toContain("(no log found)")
    expect(reports.repo()).toBe(DEFAULT_BUG_REPO)
  })
})

describe("error log", () => {
  it("uses only the GOT6_LOG_FILE override", () => {
    expect(logFilePath({})).toBeNull()
    expect(logFilePath({ GOT6_LOG_FILE: "/tmp/a.log" })).toBe("/tmp/a.log")
  })

  it("reads the end of a file, and nothing from a missing one", async () => {
    const dir = await tempDir("got6-test-log-")
    const file = path.join(dir, "a.log")
    await writeFile(file, "0123456789")
    expect(await readFileEnd(file, 4)).toBe("6789")
    expect(await readFileEnd(file)).toBe(await readFile(file, "utf8"))
    expect(await readFileEnd(path.join(dir, "none.log"))).toBe("")
  })
})
