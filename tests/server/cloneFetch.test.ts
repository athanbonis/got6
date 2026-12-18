import { expect, test } from "vitest"
import { createCloneFetcher, FETCH_STALE_MS, fetchOutcome, type FetchOutcome } from "../../src/server/repos/cloneFetch.js"

const repo = { id: "r-000000000001", path: "/work/api" }

function setup(result: () => Promise<FetchOutcome> | FetchOutcome = () => "ok") {
  const calls: string[] = []
  const stamped: Array<[string, number]> = []
  let now = 1_000_000
  const fetcher = createCloneFetcher({
    run: async (folder) => {
      calls.push(folder)
      return result()
    },
    now: () => now,
    setFetched: async (id, at) => void stamped.push([id, at]),
  })
  return { fetcher, calls, stamped, tick: (ms: number) => void (now += ms) }
}

test("two requests at once run one fetch and share its result", async () => {
  let release: (outcome: FetchOutcome) => void = () => undefined
  const { fetcher, calls, stamped } = setup(() => new Promise<FetchOutcome>((resolve) => (release = resolve)))
  const a = fetcher.fetchNow(repo)
  const b = fetcher.fetchNow(repo)
  release("ok")
  expect(await a).toBe(true)
  expect(await b).toBe(true)
  expect(calls).toEqual(["/work/api"])
  expect(stamped).toEqual([[repo.id, 1_000_000]])
})

test("a failed fetch is a false, not a throw, and is not stamped", async () => {
  const { fetcher, stamped } = setup(() => "failed")
  expect(await fetcher.fetchNow(repo)).toBe(false)
  const thrown = setup(() => Promise.reject(new Error("boom")))
  expect(await thrown.fetcher.fetchNow(repo)).toBe(false)
  expect(stamped).toEqual([])
})

test("a fresh clone is not fetched again; a stale one is, after 5 minutes", async () => {
  const { fetcher, calls, tick } = setup()
  await fetcher.refreshIfStale(repo)
  await fetcher.refreshIfStale({ ...repo, fetchedAt: 1_000_000 })
  expect(calls).toHaveLength(1)
  tick(FETCH_STALE_MS - 1)
  await fetcher.refreshIfStale({ ...repo, fetchedAt: 1_000_000 })
  expect(calls).toHaveLength(1)
  tick(2)
  await fetcher.refreshIfStale({ ...repo, fetchedAt: 1_000_000 })
  expect(calls).toHaveLength(2)
})

test("a later request after the first finished runs a new fetch", async () => {
  const { fetcher, calls } = setup()
  await fetcher.fetchNow(repo)
  await fetcher.fetchNow(repo)
  expect(calls).toHaveLength(2)
})

test("fetchOutcome: ok on exit 0, auth for a sign-in failure, else failed", () => {
  expect(fetchOutcome({ code: 0, output: "" })).toBe("ok")
  expect(fetchOutcome({ code: 128, output: "fatal: could not read Username for 'https://github.com': terminal prompts disabled" })).toBe("auth")
  expect(fetchOutcome({ code: 128, output: "fatal: Cannot prompt because user interactivity has been disabled." })).toBe("auth")
  expect(fetchOutcome({ code: 128, output: "fatal: unable to access: Could not resolve host: github.com" })).toBe("failed")
})

test("needsSignIn: set by a sign-in failure, kept by another failure, cleared by a fetch that works", async () => {
  let next: FetchOutcome = "auth"
  const { fetcher, stamped } = setup(() => next)
  expect(fetcher.needsSignIn(repo.id)).toBe(false)
  expect(await fetcher.fetchNow(repo)).toBe(false)
  expect(fetcher.needsSignIn(repo.id)).toBe(true)
  expect(fetcher.needsSignIn("r-000000000002")).toBe(false)
  next = "failed"
  await fetcher.fetchNow(repo)
  expect(fetcher.needsSignIn(repo.id)).toBe(true)
  expect(stamped).toEqual([])
  next = "ok"
  expect(await fetcher.fetchNow(repo)).toBe(true)
  expect(fetcher.needsSignIn(repo.id)).toBe(false)
})
