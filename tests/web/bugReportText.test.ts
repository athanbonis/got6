import { expect, test } from "vitest"
import { failureOf, failureText, reportAsText, SCREENSHOT_NOTE } from "../../web/src/bugReportText.js"

test("failure messages are plain, and a gh message follows only for a failed filing", () => {
  expect(failureText("no_gh", "x")).toContain("gh")
  expect(failureText("no_gh", "x")).not.toContain("x ")
  expect(failureText("failed", "HTTP 404")).toBe("GitHub did not take the report. HTTP 404")
  expect(failureText("failed", null)).toBe("GitHub did not take the report.")
})

test("failureOf reads the server's error, and a 403 as signed out", () => {
  expect(failureOf(403, "forbidden")).toBe("signed_out")
  expect(failureOf(409, "no_gh")).toBe("no_gh")
  expect(failureOf(409, "not_signed_in")).toBe("not_signed_in")
  expect(failureOf(429, "limit")).toBe("limit")
  expect(failureOf(400, "bad_report")).toBe("bad_report")
  expect(failureOf(502, "failed")).toBe("failed")
  expect(failureOf(500, undefined)).toBe("failed")
})

test("the copy text has title, repo and body; the form says screenshots are not uploaded", () => {
  expect(reportAsText({ title: "[app] t", body: "b", repo: "a/b" })).toBe("[app] t\n\nRepo: a/b\n\nb")
  expect(SCREENSHOT_NOTE).toMatch(/can't be attached/)
})
