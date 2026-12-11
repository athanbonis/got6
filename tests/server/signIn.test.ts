import { expect, test } from "vitest"
import { createSignIn } from "../../src/server/http/signIn.js"

const KEY = "a".repeat(64)

function setup(port: number | null = 4517) {
  const lines: string[] = []
  const opened: string[] = []
  const signIn = createSignIn({ url: (key) => (port === null ? null : `http://127.0.0.1:${port}/?key=${key}`), openBrowser: (url) => opened.push(url), print: (line) => lines.push(line), now: () => new Date(0) })
  return { signIn, lines, opened }
}

test("a request opens the link in the browser and logs it without the key", () => {
  const { signIn, lines, opened } = setup()
  signIn.deliver(KEY)
  expect(opened).toEqual([`http://127.0.0.1:4517/?key=${KEY}`])
  expect(lines).toHaveLength(1)
  expect(lines[0]).toContain("Sign-in asked for")
  expect(lines[0]).not.toContain(KEY)
})

test("each use is logged, and nothing goes out before the server listens", () => {
  const { signIn, lines, opened } = setup(null)
  signIn.deliver(KEY)
  expect(opened).toEqual([])
  signIn.used()
  expect(lines).toEqual([expect.stringContaining("Signed in with a one-time link.")])
})
