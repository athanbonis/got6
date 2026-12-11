import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import type { PersonInput } from "../../src/shared/people.js"
import { diskPeopleFiles, jobLimits, memoryPeopleFiles, openPeople, parsePeople } from "../../src/server/lead/people.js"

const RAE: PersonInput = { name: "Rae", role: "reviewer", avatar: null, spaces: [{ workspaceId: "w1", label: "alpha", access: "read" }], mode: "ask" }

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "got6-people-"))
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

let ids = 0
const nextId = () => `${String(++ids).padStart(12, "a")}`

test("a job's notebook is kept under the person as jobs/<date>.md, a second that day as -2", async () => {
  const files = diskPeopleFiles(dir)
  await files.writeJobNotebook("aaaaaaaaaaa1", "2026-11-30", "first")
  await files.writeJobNotebook("aaaaaaaaaaa1", "2026-11-30", "second")
  const jobs = path.join(dir, "people", "aaaaaaaaaaa1", "jobs")
  expect(await readFile(path.join(jobs, "2026-11-30.md"), "utf8")).toBe("first")
  expect(await readFile(path.join(jobs, "2026-11-30-2.md"), "utf8")).toBe("second")
})

test("nobody at first; people survive a reopen, and an old enabled field is ignored", async () => {
  const files = diskPeopleFiles(dir)
  const people = await openPeople(files, nextId)
  expect(people.list()).toEqual([])
  const added = await people.add(RAE)
  expect(added.ok).toBe(true)
  const again = await openPeople(diskPeopleFiles(dir))
  expect(again.list()).toEqual([{ id: added.ok ? added.person.id : "", ...RAE }])
  expect(parsePeople(JSON.stringify({ enabled: false, people: [], jobs: [] }))).toEqual({ people: [], jobs: [] })
})

test("names are unique in any case; update and remove find people by id", async () => {
  const people = await openPeople(memoryPeopleFiles(), nextId)
  const added = await people.add(RAE)
  if (!added.ok) throw new Error("not added")
  expect(await people.add({ ...RAE, name: "rae" })).toEqual({ ok: false, error: "name_taken" })
  const sam = await people.add({ ...RAE, name: "Sam" })
  if (!sam.ok) throw new Error("not added")
  expect(await people.update(sam.person.id, { ...RAE, name: "RAE" })).toEqual({ ok: false, error: "name_taken" })
  expect(await people.update("nobody", RAE)).toEqual({ ok: false, error: "not_found" })
  expect((await people.update(added.person.id, { ...RAE, role: "frontend" })).ok).toBe(true)
  expect(people.get(added.person.id)?.role).toBe("frontend")
  expect(await people.remove(added.person.id)).toBe(true)
  expect(await people.remove(added.person.id)).toBe(false)
  expect(people.list().map((person) => person.name)).toEqual(["Sam"])
})

test("memory lives in people/<id>/memory.md and is empty until written", async () => {
  const people = await openPeople(diskPeopleFiles(dir), nextId)
  const added = await people.add(RAE)
  if (!added.ok) throw new Error("not added")
  expect(await people.memory(added.person.id)).toBe("")
  await people.setMemory(added.person.id, "## Lessons\n")
  expect(await readFile(path.join(dir, "people", added.person.id, "memory.md"), "utf8")).toBe("## Lessons\n")
  expect(await people.memory(added.person.id)).toBe("## Lessons\n")
})

test("removing a person deletes their memory folder too", async () => {
  const people = await openPeople(diskPeopleFiles(dir), nextId)
  const added = await people.add(RAE)
  if (!added.ok) throw new Error("not added")
  await people.setMemory(added.person.id, "## Lessons\n")
  expect(await people.remove(added.person.id)).toBe(true)
  expect(existsSync(path.join(dir, "people", added.person.id))).toBe(false)
  expect(await people.memory(added.person.id)).toBe("")
})

test("jobs are kept by pane, updated and removed", async () => {
  const people = await openPeople(memoryPeopleFiles(), nextId)
  await people.addJob({ paneId: "pp-1", personId: "p", workspaceId: "w1", access: "read", mode: "ask", at: 1 })
  await people.updateJob("pp-1", { handoffAskedAt: "2026-11-27T10:00:00.000Z" })
  await people.updateJob("pp-9", { handedOff: true })
  expect(people.job("pp-1")).toEqual({ paneId: "pp-1", personId: "p", workspaceId: "w1", access: "read", mode: "ask", at: 1, handoffAskedAt: "2026-11-27T10:00:00.000Z" })
  await people.removeJobs(["pp-1"])
  expect(people.jobs()).toEqual([])
})

test("a broken or foreign file reads as empty; bad entries are skipped", async () => {
  expect(parsePeople("not json")).toEqual({ people: [], jobs: [] })
  const raw = JSON.stringify({ enabled: true, people: [{ id: "../x", ...RAE }, { id: "aaaaaaaaaaaa", ...RAE }, { id: "bbbbbbbbbbbb", ...RAE }], jobs: [{ paneId: 1 }] })
  await writeFile(path.join(dir, "people.json"), raw)
  const people = await openPeople(diskPeopleFiles(dir))
  expect(people.list().map((person) => person.id)).toEqual(["aaaaaaaaaaaa"])
  expect(people.jobs()).toEqual([])
})

test("a job's limits are its mode and read-only for read access; none for a plain agent", () => {
  expect(jobLimits({ paneId: "p", personId: "x", workspaceId: "w1", access: "read", mode: "ask", at: 0 })).toEqual({ mode: "ask", readOnly: true })
  expect(jobLimits({ paneId: "p", personId: "x", workspaceId: "w1", access: "edit", mode: "auto", at: 0 })).toEqual({ mode: "auto", readOnly: false })
  expect(jobLimits(undefined)).toBeNull()
})
