import { expect, test } from "vitest"
import { PAGE_CSP, pageCsp } from "../../src/server/core/pageCsp.js"

function directive(csp: string, name: string): string[] {
  const found = csp.split("; ").find((part) => part.startsWith(`${name} `))
  return found === undefined ? [] : found.split(" ").slice(1)
}

test("voice off (the default): the page loads only its own files and runs no wasm", () => {
  expect(PAGE_CSP).toBe(pageCsp(false))
  expect(directive(PAGE_CSP, "connect-src")).toEqual(["'self'"])
  expect(directive(PAGE_CSP, "script-src")).toEqual(["'self'"])
})

test("voice on: the model may come from Hugging Face only, and nothing else opens up", () => {
  const csp = pageCsp(true)
  expect(directive(csp, "connect-src")).toEqual(["'self'"])
  expect(directive(csp, "script-src")).toEqual(["'self'", "'wasm-unsafe-eval'"])
  expect(directive(csp, "default-src")).toEqual(["'self'"])
  expect(csp).not.toContain(" 'unsafe-eval'")
  expect(csp.replace(/connect-src [^;]+|script-src [^;]+/g, "")).toBe(PAGE_CSP.replace(/connect-src [^;]+|script-src [^;]+/g, ""))
})
