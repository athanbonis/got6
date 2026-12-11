import { expect, test } from "vitest"
import { classifyCloneFailure, cloneFailureText, createCloneJobs } from "../../src/server/repos/cloneJobs.js"

test("one clone per repo at a time, any letter case; finish frees it", () => {
  const jobs = createCloneJobs()
  expect(jobs.start("acme/web", "w1")).toBe(true)
  expect(jobs.start("Acme/Web", "w2")).toBe(false)
  expect(jobs.running("acme/web")).toBe(true)
  expect(jobs.forSpace("w1")).toEqual(["acme/web"])
  expect(jobs.forSpace("w2")).toEqual([])
  jobs.finish("acme/web")
  expect(jobs.forSpace("w1")).toEqual([])
  expect(jobs.start("acme/web", "w2")).toBe(true)
})

test("git's stderr is sorted into a short kind", () => {
  expect(classifyCloneFailure("fatal: Authentication failed for 'https://github.com/a/b/'")).toBe("auth")
  expect(classifyCloneFailure("error: unable to create file x/y: Filename too long")).toBe("long_paths")
  expect(classifyCloneFailure("fatal: unable to access 'https://x/': Could not resolve host: github.com")).toBe("network")
  expect(classifyCloneFailure("Command failed: git clone (killed)")).toBe("network")
  expect(classifyCloneFailure("error: write failed: No space left on device")).toBe("disk_full")
  expect(classifyCloneFailure("fatal: something odd")).toBe("other")
})

test("the reason is plain words plus git's line", () => {
  const text = cloneFailureText("Cloning into 'x'...\nerror: unable to create file a: Filename too long\nfatal: unable to checkout working tree")
  expect(text).toContain("too long")
  expect(text).toContain("error: unable to create file a: Filename too long / fatal: unable to checkout working tree")
})
