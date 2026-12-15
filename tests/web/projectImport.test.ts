import { expect, test } from "vitest"
import type { CloneRepoResult, CreateSpaceResult } from "../../web/src/api.js"
import { importAll, importOne, importRows, importText, withFreeName, type ImportRow } from "../../web/src/projectImport.js"
import type { FoundProject } from "../../src/shared/foundProjects.js"

const project = (over: Partial<FoundProject>): FoundProject => ({ name: "shop", repo: "acme/shop", folder: "/w/shop", lastUsed: 1, seen: [], notes: [], state: "new", source: "history", place: null, chips: [], fold: null, ...over })

function fakes(opts: { taken?: string[]; cloneFails?: string[] } = {}) {
  const calls: string[] = []
  const taken = new Set(opts.taken ?? [])
  return {
    calls,
    deps: {
      clone: async (repo: string): Promise<CloneRepoResult> => {
        calls.push(`clone ${repo}`)
        return opts.cloneFails?.includes(repo) ? { ok: false, error: "auth" } : { ok: true, path: `/got6/${repo}` }
      },
      create: async (name: string, folder: string | null): Promise<CreateSpaceResult> => {
        calls.push(`create ${name} ${folder ?? "plain"}`)
        if (taken.has(name)) return { ok: false, error: "name_taken" }
        taken.add(name)
        return { ok: true, workspaceId: `w-${name}` }
      },
      setEmoji: async () => undefined,
    },
  }
}

test("each ticked project is made once, in order: clone then space; plain folders get a plain space", async () => {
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
  const create = withFreeName(async () => ({ ok: false, error: "name_taken" }))
  expect(await create("x", null)).toEqual({ ok: false, error: "name_taken" })
  const { calls, deps } = fakes()
  const done: ImportRow = { key: "a/b", name: "b", repo: "a/b", status: "done", error: null }
  await importAll([done], deps, () => undefined)
  expect(calls).toEqual([])
  const retried = await importOne({ ...done, status: "waiting" }, deps, () => undefined)
  expect(retried.status).toBe("done")
})
