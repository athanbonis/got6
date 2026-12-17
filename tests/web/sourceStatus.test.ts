import { expect, test } from "vitest"
import { searchingSources } from "../../src/shared/foundSnapshot.js"
import { statusRows } from "../../web/src/sourceStatus.js"

test("every source starts as Searching…", () => {
  expect(statusRows(searchingSources(), true).map((row) => [row.name, row.text])).toEqual([
    ["herdr", "Searching…"], ["Orca", "Searching…"], ["tmux", "Searching…"], ["Git folders", "Searching…"], ["Agent history", "Searching…"],
  ])
})

test("found, found nothing, not running (with Retry) and not installed", () => {
  const rows = statusRows({ herdr: { kind: "not_running" }, orca: { kind: "not_installed" }, tmux: { kind: "found", count: 0 }, git: { kind: "found", count: 3 }, history: { kind: "found", count: 1 } }, false)
  expect(rows.map((row) => [row.id, row.text, row.retry])).toEqual([
    ["herdr", "herdr is installed but not running. Start it, then", true],
    ["tmux", "Nothing found", false],
    ["git", "Found 3", false],
    ["history", "Found 1", false],
  ])
  const none = statusRows({ ...searchingSources(), herdr: { kind: "not_installed" } }, true)
  expect(none[0]).toMatchObject({ id: "herdr", text: "Not installed", retry: false })
})

test("tmux with no server is just Not running, with no Retry; only herdr asks to be started", () => {
  const rows = statusRows({ ...searchingSources(), tmux: { kind: "not_running" } }, true)
  expect(rows.find((row) => row.id === "tmux")).toMatchObject({ text: "Not running", retry: false })
})

test("Orca not answering is told by its own note, and a source that never answered is hidden once the search is over", () => {
  const rows = statusRows({ ...searchingSources(), orca: { kind: "not_running" } }, false)
  expect(rows).toEqual([])
})
