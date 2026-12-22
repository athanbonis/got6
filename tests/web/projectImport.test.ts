import { expect, test } from "vitest"
import type { CloneRepoResult, CreateSpaceResult, StartResult } from "../../web/src/api.js"
import { createOnce, importAll, importLine, importOne, importRows, importText, makesOutside, type ImportRow, type LostCreate, type SpaceRef } from "../../web/src/projectImport.js"
import type { FoundProject } from "../../src/shared/foundProjects.js"

const project = (over: Partial<FoundProject>): FoundProject => ({ name: "shop", repo: "acme/shop", folder: "/w/shop", lastUsed: 1, seen: [], notes: [], state: "new", source: "history", place: null, chips: [], fold: null, ...over })

function fakes(opts: { taken?: string[]; cloneFails?: string[]; resume?: StartResult } = {}) {
  const calls: string[] = []
  const taken = new Set(opts.taken ?? [])
  const spaces: SpaceRef[] = [...taken].map((label) => ({ id: `old-${label}`, label }))
  return {
    calls,
    spaces,
    deps: {
      spaces: async (): Promise<SpaceRef[] | null> => [...spaces],
      clone: async (repo: string): Promise<CloneRepoResult> => {
        calls.push(`clone ${repo}`)
        return opts.cloneFails?.includes(repo) ? { ok: false, error: "auth" } : { ok: true, path: `/got6/${repo}` }
      },
      create: async (name: string, folder: string | null, _grant?: string | null, approve?: boolean): Promise<CreateSpaceResult> => {
        calls.push(`create ${name} ${folder ?? "plain"}${approve === true ? " approved" : ""}`)
        if (taken.has(name)) return { ok: false, error: "name_taken" }
        taken.add(name)
        spaces.push({ id: `w-${name}`, label: name })
        return { ok: true, workspaceId: `w-${name}` }
      },
      setEmoji: async () => undefined,
      resume: async (workspaceId: string, session: { kind: string; id: string }): Promise<StartResult> => {
        calls.push(`resume ${workspaceId} ${session.kind}:${session.id}`)
        return opts.resume ?? { ok: true, paneId: "w:p1" }
      },
    },
  }
}

test("each ticked project is made once, in order: clone then project; plain folders get a plain project", async () => {
  const { calls, deps } = fakes()
  const seen: ImportRow[] = []
  const rows = importRows([project({}), project({ name: "notes", repo: null, folder: "/w/notes" })])
  const out = await importAll(rows, deps, (row) => seen.push(row))
  expect(calls).toEqual(["clone acme/shop", "create shop /got6/acme/shop", "create notes plain"])
  expect(out.map((r) => r.status)).toEqual(["done", "done"])
  expect(seen.map((r) => `${r.key}:${r.status}`)).toEqual(["acme/shop:cloning", "acme/shop:creating", "acme/shop:done", "/w/notes:creating", "/w/notes:done"])
})

test("a taken name gets -2 and on; a failed clone fails that row only, with a plain reason", async () => {
  const { calls, deps } = fakes({ taken: ["shop", "shop-2"], cloneFails: ["acme/api"] })
  const out = await importAll(importRows([project({ name: "api", repo: "acme/api" }), project({})]), deps, () => undefined)
  expect(out[0]).toMatchObject({ status: "failed", error: "Could not reach that repo. Sign in with gh or git first." })
  expect(out[1].status).toBe("done")
  expect(calls).toEqual(["clone acme/api", "clone acme/shop", "create shop /got6/acme/shop", "create shop-2 /got6/acme/shop", "create shop-3 /got6/acme/shop"])
  expect(importText(out[0])).toBe("Could not reach that repo. Sign in with gh or git first.")
})

test("after five taken names it gives up; rows already done are not run again", async () => {
  const create = createOnce({ create: async () => ({ ok: false, error: "name_taken" }), spaces: async () => [] }, undefined, () => undefined)
  expect(await create("x", null)).toEqual({ ok: false, error: "name_taken" })
  const { calls, deps } = fakes()
  const done: ImportRow = { key: "a/b", name: "b", repo: "a/b", status: "done", error: null, outside: null, resumed: null }
  await importAll([done], deps, () => undefined)
  expect(calls).toEqual([])
  const retried = await importOne({ ...done, status: "waiting" }, deps, () => undefined)
  expect(retried.status).toBe("done")
})

const withSession = (over: Partial<FoundProject> = {}): FoundProject => project({ session: { kind: "claude", id: "sess-1" }, ...over })

test("a row with its resume box on is made on its own folder, approved, then one resume; no clone", async () => {
  const { calls, deps } = fakes()
  const rows = importRows([withSession(), project({ name: "api", repo: "acme/api", folder: "/w/api" })])
  expect(rows.map((r) => r.outside)).toEqual([{ folder: "/w/shop", session: { kind: "claude", id: "sess-1" } }, null])
  const out = await importAll(rows, deps, () => undefined)
  expect(calls).toEqual(["create shop /w/shop approved", "resume w-shop claude:sess-1", "clone acme/api", "create api /got6/acme/api"])
  expect(importText(out[0])).toBe("made, session resumed")
})

test("unticking resume keeps today's way: a GitHub repo is cloned, a plain folder gets an empty project", async () => {
  const { calls, deps } = fakes()
  const off = new Set(["acme/shop"])
  const rows = importRows([withSession(), withSession({ name: "notes", repo: null, folder: "/w/notes" })], { resumeOff: off })
  expect(rows.map((r) => r.outside)).toEqual([null, { folder: "/w/notes", session: { kind: "claude", id: "sess-1" } }])
  await importAll([rows[0]], deps, () => undefined)
  expect(calls).toEqual(["clone acme/shop", "create shop /got6/acme/shop"])
})

test("a typed folder follows the same rule: resume off, a GitHub repo clones and a plain folder gets an empty project", async () => {
  const { calls, deps } = fakes()
  const rows = importRows([project({ name: "notes", repo: null, folder: "/w/notes" }), withSession()], { resumeOff: new Set(["acme/shop"]) })
  expect(rows.map((r) => r.outside)).toEqual([null, null])
  await importAll(rows, deps, () => undefined)
  expect(calls).toEqual(["create notes plain", "clone acme/shop", "create shop /got6/acme/shop"])
  expect(makesOutside(project({}), {})).toBe(false)
})

test("a typed folder with its resume box on is made on itself and resumed", async () => {
  const { calls, deps } = fakes()
  const rows = importRows([withSession({ name: "notes", repo: null, folder: "/w/notes" })])
  expect(rows[0].outside).toEqual({ folder: "/w/notes", session: { kind: "claude", id: "sess-1" } })
  await importAll(rows, deps, () => undefined)
  expect(calls).toEqual(["create notes /w/notes approved", "resume w-notes claude:sess-1"])
})

test("a resume that fails leaves the project and says why; a refused approval fails the row", async () => {
  const failing = fakes({ resume: { ok: false, error: "session_not_found" } })
  const [row] = await importAll(importRows([withSession()]), failing.deps, () => undefined)
  expect(row.status).toBe("done")
  expect(importText(row)).toBe("made, session not resumed: That session is no longer saved.")
  const refusing = { ...fakes().deps, create: async (): Promise<CreateSpaceResult> => ({ ok: false, error: "folder_refused" }) }
  const [bad] = await importAll(importRows([withSession()]), refusing, () => undefined)
  expect([bad.status, bad.error]).toEqual(["failed", "Got6 can't use that folder: it is your home folder, or one of Got6's own."])
})

test("a resume that throws is a note, not a failed project", async () => {
  const { deps } = fakes()
  const [row] = await importAll(importRows([withSession()]), { ...deps, resume: async () => Promise.reject(new Error("x")) }, () => undefined)
  expect([row.status, row.resumed]).toEqual(["done", { failed: "Could not reach Got6. Try again." }])
})

test("a create whose answer was lost: the retry takes the project it finds, then resumes; never a second project", async () => {
  const { calls, deps } = fakes()
  let dropped = false
  const flaky: typeof deps = {
    ...deps,
    create: async (...args) => {
      const made = await deps.create(...args)
      if (dropped) return made
      dropped = true
      return { ok: false, error: "network" }
    },
  }
  const [failed] = await importAll(importRows([withSession()]), flaky, () => undefined)
  expect([failed.status, failed.lost]).toEqual(["failed", { name: "shop", before: [] }])
  const again = await importOne({ ...failed, status: "waiting", error: null }, flaky, () => undefined)
  expect([again.status, again.resumed, again.lost]).toEqual(["done", "started", undefined])
  expect(calls).toEqual(["create shop /w/shop approved", "resume w-shop claude:sess-1"])
})

test("a lost answer with no project behind it is asked again", async () => {
  const { calls, deps } = fakes()
  const lost: LostCreate = { name: "shop", before: [] }
  const again = await importOne({ ...importRows([project({})])[0], lost }, deps, () => undefined)
  expect(again.status).toBe("done")
  expect(calls).toEqual(["clone acme/shop", "create shop /got6/acme/shop"])
})

test("a project of that name that was there before is never taken as ours", async () => {
  const { calls, deps } = fakes({ taken: ["shop"] })
  const lost: LostCreate = { name: "shop", before: ["old-shop"] }
  await importOne({ ...importRows([project({})])[0], lost }, deps, () => undefined)
  expect(calls).toEqual(["clone acme/shop", "create shop /got6/acme/shop", "create shop-2 /got6/acme/shop"])
})

test("when the projects can't be read nothing is made", async () => {
  const { calls, deps } = fakes()
  const out = await importOne(importRows([project({ repo: null })])[0], { ...deps, spaces: async () => null }, () => undefined)
  expect(out.status).toBe("failed")
  expect(calls).toEqual([])
})

test("the line above the rows never claims a project that failed", () => {
  const rows = (...statuses: ImportRow["status"][]): ImportRow[] => statuses.map((status, n) => ({ key: `a/${n}`, name: `${n}`, repo: `a/${n}`, status, error: null, outside: null, resumed: null }))
  expect(importLine(rows("done", "failed", "creating"))).toContain("You can go on.")
  expect(importLine(rows("failed", "waiting"))).toContain("You can go on.")
  expect(importLine(rows("done", "done"))).toBe("Your projects are on the Lead page.")
  expect(importLine(rows("done"))).toBe("Your project is on the Lead page.")
  expect(importLine(rows("done", "failed", "done"))).toBe("2 of 3 made, on the Lead page. 1 failed: retry it here.")
  expect(importLine(rows("done", "failed", "failed"))).toBe("1 of 3 made, on the Lead page. 2 failed: retry them here.")
  expect(importLine(rows("failed", "failed"))).toBe("All of them failed. Retry them here.")
  expect(importLine(rows("failed"))).toBe("It failed. Retry it here.")
})
