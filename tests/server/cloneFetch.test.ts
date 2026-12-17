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
  let release: (ok: boolean) => void = () => undefined
  const { fetcher, calls, stamped } = setup(() => new Promise<FetchOutcome>((resolve) => (release = (ok) => resolve(ok ? "ok" : "failed"))))
  const a = fetcher.fetchNow(repo)
  const b = fetcher.fetchNow(repo)
  release(true)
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

test("a sign-in failure marks the repo until a fetch works; other failures leave the mark as it is", async () => {
  let outcome: FetchOutcome = "auth"
  const { fetcher } = setup(() => outcome)
  expect(fetcher.needsSignIn(repo.id)).toBe(false)
  expect(await fetcher.fetchNow(repo)).toBe(false)
  expect(fetcher.needsSignIn(repo.id)).toBe(true)
  outcome = "failed"
  await fetcher.fetchNow(repo)
  expect(fetcher.needsSignIn(repo.id)).toBe(true)
  outcome = "ok"
  await fetcher.fetchNow(repo)
  expect(fetcher.needsSignIn(repo.id)).toBe(false)
})

test("git's output tells a sign-in failure from others", () => {
  expect(fetchOutcome({ code: 0, output: "" })).toBe("ok")
  expect(fetchOutcome({ code: 128, output: "fatal: Cannot prompt because user interactivity has been disabled.\nfatal: could not read Username for 'https://github.com': terminal prompts disabled" })).toBe("auth")
  expect(fetchOutcome({ code: 128, output: "remote: Invalid username or token.\nfatal: Authentication failed for 'https://github.com/o/r.git/'" })).toBe("auth")
  expect(fetchOutcome({ code: 128, output: "fatal: unable to access 'https://github.com/o/r.git/': Could not resolve host: github.com" })).toBe("failed")
})
