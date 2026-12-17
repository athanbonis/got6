import { expect, test } from "vitest"
import { createPhoneHistory } from "../../web/src/phoneHistory.js"

// A browser's history: go() lands later, with a popstate.
function browser(start: string) {
  const entries: { hash: string; state: unknown }[] = [{ hash: "", state: null }, { hash: start, state: null }]
  let at = 1
  const listeners: (() => void)[] = []
  const waiting: (() => void)[] = []
  const hashOf = (url: string | URL | null | undefined): string => String(url).slice(String(url).indexOf("#"))
  const win = {
    history: {
      get state() {
        return entries[at].state
      },
      pushState: (state: unknown, _title: string, url?: string | URL | null) => {
        entries.splice(at + 1, entries.length, { hash: hashOf(url), state })
        at += 1
      },
      replaceState: (state: unknown, _title: string, url?: string | URL | null) => {
        entries[at] = { hash: hashOf(url), state }
      },
      go: (steps = 0) => {
        waiting.push(() => {
          at = Math.max(0, Math.min(entries.length - 1, at + steps))
          for (const listener of listeners) listener()
        })
      },
    },
    location: {
      pathname: "/",
      search: "",
      get hash() {
        return entries[at].hash
      },
    },
    addEventListener: (_type: "popstate", listener: () => void) => void listeners.push(listener),
    announce: () => undefined,
    later: () => 0,
    cancel: () => undefined,
  }
  const settle = (): void => {
    for (let run = waiting.shift(); run; run = waiting.shift()) run()
  }
  return {
    phone: createPhoneHistory(win),
    settle,
    back: () => {
      win.history.go(-1)
      settle()
    },
    // What Back walks through, up to where the page is.
    trail: () => entries.slice(1, at + 1).map((entry) => entry.hash),
  }
}

test("a link straight into a space has the list below it, so Back reaches the list", () => {
  const b = browser("#/space/w1/links")
  b.phone.seed()
  expect(b.trail()).toEqual(["#/spaces", "#/space/w1", "#/space/w1/links"])
  b.phone.seed()
  expect(b.trail()).toHaveLength(3)
  b.back()
  b.back()
  expect(b.trail()).toEqual(["#/spaces"])
})

test("a sheet takes one Back, and leaves no entry when it closes from the page", () => {
  const b = browser("#/space/w1")
  b.phone.seed()
  let open = true
  b.phone.openSheet(() => (open = false))
  expect(b.trail()).toHaveLength(3)
  b.back()
  expect(open).toBe(false)
  expect(b.trail()).toEqual(["#/spaces", "#/space/w1"])
  const release = b.phone.openSheet(() => undefined)
  release()
  b.settle()
  expect(b.trail()).toEqual(["#/spaces", "#/space/w1"])
})

test("a page opened from a sheet takes the sheet's place", () => {
  const b = browser("#/space/w1")
  b.phone.seed()
  let open = true
  b.phone.openSheet(() => (open = false))
  b.phone.go({ view: "space", id: "w1", page: "about" })
  b.settle()
  expect(open).toBe(false)
  expect(b.trail()).toEqual(["#/spaces", "#/space/w1", "#/space/w1/about"])
  b.phone.go({ view: "spaces" })
  b.settle()
  expect(b.trail()).toEqual(["#/spaces"])
})

test("a move from an entry without levels (a window just made narrow) gives it levels first", () => {
  const b = browser("#/space/w1")
  b.phone.go({ view: "space", id: "w1", page: "links" })
  b.settle()
  expect(b.trail()).toEqual(["#/spaces", "#/space/w1", "#/space/w1/links"])
})

test("Progress goes back to where it was opened from; from a link, to Lead", () => {
  const progress = { view: "space", id: "w1", page: "progress" } as const
  for (const start of ["#/lead", "#/spaces", "#/space/w2"]) {
    const b = browser(start)
    b.phone.seed()
    const before = b.trail()
    b.phone.go(progress)
    b.settle()
    expect(b.trail()).toEqual([...before, "#/space/w1/progress"])
    b.back()
    expect(b.trail()).toEqual(before)
    // The page's own back arrow does the same.
    b.phone.go(progress)
    b.settle()
    b.phone.back({ view: "lead" })
    b.settle()
    expect(b.trail()).toEqual(before)
  }
  const link = browser("#/space/w1/progress")
  link.phone.seed()
  link.settle()
  expect(link.trail()).toEqual(["#/lead", "#/space/w1/progress"])
  link.phone.back({ view: "lead" })
  link.settle()
  expect(link.trail()).toEqual(["#/lead"])
})
