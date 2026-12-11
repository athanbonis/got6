import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { afterEach, beforeEach, expect, test } from "vitest"
import { DECISIONS_HEADER, parseEntries } from "../../src/server/spaces/decisionLog.js"
import { buildLog, fileHash, lineHash } from "../../src/server/spaces/decisionRows.js"
import { diskSpaceDecisions } from "../../src/server/spaces/spaceDecisions.js"
import { makeTempDir } from "./tempDir.js"

let dir: string
let root: string
let data: string

beforeEach(async () => {
  dir = await makeTempDir("got6-decisions-")
  root = path.join(dir, "Got6")
  data = path.join(dir, "data")
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const entry = (question: string) => ({ at: new Date(2026, 11, 1, 9, 0), question, answer: "yes", reason: "", who: "owner", link: "card d1" })

test("a plain space folder holds DECISIONS.md; a repo or no folder uses the data folder", async () => {
  const decisions = diskSpaceDecisions(data, root)
  const plain = path.join(root, "spaces", "notes")
  const repo = path.join(root, "spaces", "a-repo")
  await mkdir(path.join(repo, ".git"), { recursive: true })
  expect(decisions.fileFor("w1", plain)).toBe(path.join(plain, "DECISIONS.md"))
  expect(decisions.fileFor("w1", repo)).toBe(path.join(data, "decisions", "w1.md"))
  expect(decisions.fileFor("w1", path.join(dir, "elsewhere"))).toBe(path.join(data, "decisions", "w1.md"))
  expect(decisions.fileFor("w/1", null)).toBe(path.join(data, "decisions", "w%2F1.md"))
})

test("appends one line at a time under a header, in order, and never rewrites what the owner edited", async () => {
  const decisions = diskSpaceDecisions(data, root)
  const file = decisions.fileFor("w1", null)
  expect(decisions.readNow(file)).toBe("")
  await Promise.all(["one", "two", "three"].map((question) => decisions.append(file, entry(question))))
  const first = await readFile(file, "utf8")
  expect(first.startsWith(DECISIONS_HEADER)).toBe(true)
  expect(first.split("\n").filter((line) => line.startsWith("- ")).map((line) => line.split(" · ")[1])).toEqual(["one → yes", "two → yes", "three → yes"])
  await writeFile(file, "# Mine\n\n- my own line\n", "utf8")
  await decisions.append(file, entry("four"))
  const after = await readFile(file, "utf8")
  expect(after.startsWith("# Mine\n\n- my own line\n- 2026-12-01 09:00 · four → yes")).toBe(true)
  expect(decisions.readNow(file)).toBe(after)
})

const space = { id: "w1", label: "a", archived: false }

test("Got6 keeps a hash of each line it writes and of the file; a hand edit no longer matches", async () => {
  const decisions = diskSpaceDecisions(data, root)
  const file = decisions.fileFor("w1", null)
  expect(await decisions.known(file)).toBeNull()
  await decisions.append(file, entry("one"))
  await decisions.append(file, entry("two"))
  const known = await decisions.known(file)
  expect(known?.lines).toHaveLength(2)
  const text = (await decisions.readAll(file)) ?? ""
  expect(known?.file).toBe(fileHash(text))
  expect(known?.lines).toEqual(parseEntries(text).map((one) => lineHash(one.line)))
  // A new instance reads the same record from disk.
  expect(await diskSpaceDecisions(data, root).known(file)).toEqual(known)
  await writeFile(file, text.replace("one", "ONE"), "utf8")
  const log = buildLog([{ space, file, text: await decisions.readAll(file), known: await decisions.known(file) }], () => undefined)
  expect(log.rows.map((row) => row.edited)).toEqual([true, false])
})

test("lines already in a file Got6 had not written before are trusted at the first append", async () => {
  const decisions = diskSpaceDecisions(data, root)
  const file = decisions.fileFor("w1", null)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, "# Old\n\n- 2026-11-01 09:00 · old → yes · - · owner · card x\n", "utf8")
  await decisions.append(file, entry("new"))
  const log = buildLog([{ space, file, text: await decisions.readAll(file), known: await decisions.known(file) }], () => undefined)
  expect(log.rows.map((row) => row.edited)).toEqual([false, false])
})

test("readAll is null for no file; list shows the data folder's files", async () => {
  const decisions = diskSpaceDecisions(data, root)
  expect(await decisions.list()).toEqual([])
  expect(await decisions.readAll(path.join(data, "decisions", "none.md"))).toBeNull()
  await decisions.append(decisions.fileFor("w1", null), entry("one"))
  await decisions.append(decisions.fileFor("w/2", null), entry("two"))
  expect((await decisions.list()).sort()).toEqual([path.join(data, "decisions", "w%2F2.md"), path.join(data, "decisions", "w1.md")])
})

test("a repo space's decisions file is an absolute path in the data folder, whatever cwd the agent runs in", async () => {
  const decisions = diskSpaceDecisions(data, root)
  const repo = path.join(root, "spaces", "a-repo")
  await mkdir(path.join(repo, ".git"), { recursive: true })
  // It depends on the space's home, never on an agent's cwd (its worktree).
  const file = decisions.fileFor("w1", repo)
  expect(path.isAbsolute(file)).toBe(true)
  expect(file).toBe(path.join(data, "decisions", "w1.md"))
})
