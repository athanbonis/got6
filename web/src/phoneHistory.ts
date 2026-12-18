import { levelsFrom, levelsOf, moveBetween } from "./historyLevels.js"
import { parseHash, type Route } from "./route.js"

// What this app keeps on each history entry. It survives a reload with the entry.
interface Stamp {
  // The addresses from the top level down to this entry; null where levels don't apply (wider windows).
  levels: string[] | null
  // Set on the entry an open sheet put on top.
  sheet?: string
}

interface HistoryWindow {
  history: Pick<History, "state" | "pushState" | "replaceState" | "go">
  location: Pick<Location, "hash" | "pathname" | "search">
  addEventListener: (type: "popstate", listener: () => void) => void
  // Tells useRoute, as the browser does for its own moves.
  announce: () => void
  later: (run: () => void, ms: number) => number
  cancel: (timer: number) => void
}

// Stepping back ends with a popstate; without one (nothing to step back to) the rest still runs.
const STEP_LIMIT_MS = 600

function stampOf(state: unknown): Stamp | null {
  if (typeof state !== "object" || state === null || !("got6" in state)) return null
  const stamp = state.got6
  return typeof stamp === "object" && stamp !== null && "levels" in stamp ? (stamp as Stamp) : null
}

export interface PhoneHistory {
  // Moves between levels without leaving stale entries behind.
  go: (route: Route, instead?: boolean) => void
  // One real step back, like the browser's; with nothing below, to fallback instead.
  back: (fallback: Route) => void
  // Runs once every step back has landed, closing an open sheet first.
  settled: (run: () => void) => void
  // Gives an address opened straight from a link the levels above it.
  seed: () => void
  // Back closes the sheet; the returned function closes it from the page and takes its entry away again.
  openSheet: (close: () => void) => () => void
}

export function createPhoneHistory(win: HistoryWindow): PhoneHistory {
  const queue: (() => void)[] = []
  let stepping: number | null = null
  let sheets: { id: string; close: () => void; pushed: boolean }[] = []
  let count = 0

  const write = (kind: "pushState" | "replaceState", hash: string, stamp: Stamp): void => {
    win.history[kind]({ got6: stamp }, "", `${win.location.pathname}${win.location.search}${hash}`)
  }
  const levelsNow = (): string[] | null => {
    const levels = stampOf(win.history.state)?.levels ?? null
    return levels !== null && levels.at(-1) === win.location.hash ? levels : null
  }
  const runQueue = (): void => {
    while (stepping === null) {
      const next = queue.shift()
      if (next === undefined) return
      next()
    }
  }
  const landed = (): void => {
    if (stepping !== null) win.cancel(stepping)
    stepping = null
    runQueue()
  }
  const stepBack = (steps: number): void => {
    stepping = win.later(landed, STEP_LIMIT_MS)
    win.history.go(-steps)
  }
  const enqueue = (run: () => void): void => {
    queue.push(run)
    runQueue()
  }

  const release = (sheet: { id: string; pushed: boolean }): void => {
    if (!sheets.some((other) => other.id === sheet.id)) return
    sheets = sheets.filter((other) => other.id !== sheet.id)
    enqueue(() => {
      if (sheet.pushed && stampOf(win.history.state)?.sheet === sheet.id) stepBack(1)
    })
  }
  const closeSheets = (): void => {
    for (const sheet of [...sheets].reverse()) {
      release(sheet)
      sheet.close()
    }
  }

  win.addEventListener("popstate", () => {
    if (stepping !== null) return landed()
    const top = stampOf(win.history.state)?.sheet
    const gone = sheets.filter((sheet) => sheet.pushed && sheet.id !== top)
    sheets = sheets.filter((sheet) => !gone.includes(sheet))
    for (const sheet of gone) sheet.close()
    // Forward onto a sheet that is closed: there is nothing to show there.
    if (top !== undefined && !sheets.some((sheet) => sheet.id === top)) stepBack(1)
  })

  // An entry from a link or a wider window has no levels yet: they go below it.
  const stampHere = (): void => {
    if (levelsNow() !== null) return
    const levels = levelsOf(parseHash(win.location.hash))
    levels[levels.length - 1] = win.location.hash
    write("replaceState", levels[0], { levels: levels.slice(0, 1) })
    levels.slice(1).forEach((hash, index) => write("pushState", hash, { levels: levels.slice(0, index + 2) }))
  }

  const apply = (route: Route, instead: boolean): void => {
    stampHere()
    const from = levelsNow() ?? [win.location.hash]
    const target = levelsFrom(route, from)
    const move = moveBetween(from, target, instead)
    const finish = (): void => {
      const below = target.length - move.push.length
      if (move.replace !== null) write("replaceState", move.replace, { levels: target.slice(0, below) })
      move.push.forEach((hash, index) => write("pushState", hash, { levels: target.slice(0, below + index + 1) }))
      if (move.replace !== null || move.push.length > 0) win.announce()
    }
    if (move.back === 0) return finish()
    queue.unshift(finish)
    stepBack(move.back)
  }

  const settled = (run: () => void): void => {
    closeSheets()
    enqueue(run)
  }

  return {
    go: (route, instead = false) => settled(() => apply(route, instead)),
    back: (fallback) =>
      settled(() => {
        stampHere()
        if ((levelsNow()?.length ?? 0) > 1) stepBack(1)
        else apply(fallback, true)
      }),
    settled,
    seed: () =>
      enqueue(() => {
        const stamp = stampOf(win.history.state)
        // Reloaded with a sheet open: the sheet is gone, so is its entry.
        if (stamp?.sheet !== undefined && !sheets.some((sheet) => sheet.id === stamp.sheet)) stepBack(1)
        queue.unshift(stampHere)
      }),
    openSheet: (close) => {
      count += 1
      const sheet = { id: `${Date.now()}-${count}`, close, pushed: false }
      sheets = [...sheets, sheet]
      enqueue(() => {
        if (!sheets.some((other) => other.id === sheet.id)) return
        sheet.pushed = true
        write("pushState", win.location.hash, { levels: levelsNow(), sheet: sheet.id })
      })
      return () => release(sheet)
    },
  }
}

let shared: PhoneHistory | null = null

export function phoneHistory(): PhoneHistory {
  shared ??= createPhoneHistory({
    history: window.history,
    location: window.location,
    addEventListener: (type, listener) => window.addEventListener(type, listener),
    announce: () => window.dispatchEvent(new HashChangeEvent("hashchange")),
    later: (run, ms) => window.setTimeout(run, ms),
    cancel: (timer) => window.clearTimeout(timer),
  })
  return shared
}
