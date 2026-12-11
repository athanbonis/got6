import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test } from "vitest"
import { exitOnSignals, exitSignals, runOnExit, type ExitProcess } from "../../src/server/cli/exitSignals.js"

// A process stand-in: exit(code) runs the "exit" listeners, as Node does.
function fakeProcess() {
  const listeners = new Map<string, (() => void)[]>()
  const exits: number[] = []
  const proc: ExitProcess = {
    on: (event, listener) => void listeners.set(event, [...(listeners.get(event) ?? []), listener]),
    exit: (code) => {
      exits.push(code)
      for (const listener of listeners.get("exit") ?? []) listener()
    },
  }
  const emit = (event: string): void => {
    for (const listener of listeners.get(event) ?? []) listener()
  }
  return { proc, listeners, exits, emit }
}

test("SIGINT, SIGTERM and SIGHUP stop Got6; on Windows SIGINT, SIGBREAK and SIGHUP", () => {
  expect(exitSignals("linux")).toEqual(["SIGINT", "SIGTERM", "SIGHUP"])
  expect(exitSignals("darwin")).toEqual(["SIGINT", "SIGTERM", "SIGHUP"])
  expect(exitSignals("win32")).toEqual(["SIGINT", "SIGBREAK", "SIGHUP"])
  for (const platform of ["linux", "win32"] as const) {
    const fake = fakeProcess()
    exitOnSignals(fake.proc, platform)
    expect([...fake.listeners.keys()]).toEqual(exitSignals(platform))
  }
})

test("each signal ends in exit, which stops every agent run and every shell run, past one that throws", () => {
  for (const signal of exitSignals("linux")) {
    const fake = fakeProcess()
    const done: string[] = []
    const requests = { cancelAll: () => void done.push("cancelAll") }
    const engine = {
      stopAll: () => {
        done.push("stopAll")
        throw new Error("stop failed")
      },
    }
    const shellRuns = { killAll: () => void done.push("killAll") }
    runOnExit(fake.proc, [() => requests.cancelAll(), () => engine.stopAll()])
    runOnExit(fake.proc, [() => shellRuns.killAll()])
    exitOnSignals(fake.proc, "linux")
    fake.emit(signal)
    expect(fake.exits).toEqual([0])
    expect(done).toEqual(["cancelAll", "stopAll", "killAll"])
  }
})

test("main.ts wires the signals and runs engine stopAll, requests cancelAll and shell killAll on exit", () => {
  const main = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../src/server/main.ts"), "utf8")
  expect(main).toContain("exitOnSignals(process, process.platform)")
  expect(main).toContain("runOnExit(process, [() => requests.cancelAll(), () => engine.stopAll()])")
  expect(main).toContain("runOnExit(process, [() => shellRuns.killAll()])")
})
