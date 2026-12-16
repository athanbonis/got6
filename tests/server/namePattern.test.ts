import { expect, test } from "vitest"
import { parseNamePattern } from "../../src/server/lead/namePattern.js"

function matches(pattern: string, ...parts: string[]): boolean {
  const parsed = parseNamePattern(pattern)
  if (!parsed.ok) throw new Error(parsed.message)
  return parsed.matches(parts)
}

test("a pattern without a slash is matched against the name, at any depth", () => {
  expect(matches("*.ts", "src", "deep", "a.ts")).toBe(true)
  expect(matches("*.ts", "a.tsx")).toBe(false)
  expect(matches("?.ts", "a.ts")).toBe(true)
  expect(matches("?.ts", "ab.ts")).toBe(false)
  expect(matches("App", "src", "app")).toBe(true)
  expect(matches("*", "a")).toBe(true)
})

test("with a slash it is matched against the path below the folder; ** is any number of folders", () => {
  expect(matches("src/*.ts", "src", "a.ts")).toBe(true)
  expect(matches("src/*.ts", "src", "deep", "a.ts")).toBe(false)
  expect(matches("src/**/*.ts", "src", "a.ts")).toBe(true)
  expect(matches("src/**/*.ts", "src", "x", "y", "a.ts")).toBe(true)
  expect(matches("**/*.ts", "a.ts")).toBe(true)
  expect(matches("./src/a.ts", "src", "a.ts")).toBe(true)
  expect(matches("src/**", "lib", "a.ts")).toBe(false)
})

test("everything else is plain text, also brackets, and accents match however they are stored", () => {
  expect(matches("[id].tsx", "[id].tsx")).toBe(true)
  expect(matches("a+b.(1)", "a+b.(1)")).toBe(true)
  expect(matches("café", "café")).toBe(true)
})

test("braces, an empty or a too long pattern are refused", () => {
  for (const pattern of ["*.{ts,js}", "", " ", "/", "a".repeat(201)]) expect(parseNamePattern(pattern).ok).toBe(false)
  expect(parseNamePattern(3).ok).toBe(false)
})

test("a pattern made to be slow is still fast", () => {
  const start = performance.now()
  expect(matches(`${"*a".repeat(99)}b`, "a".repeat(255))).toBe(false)
  expect(matches(`${"**/".repeat(60)}b`, ...Array.from({ length: 20 }, () => "a".repeat(255)))).toBe(false)
  expect(performance.now() - start).toBeLessThan(200)
})
