import { expect, test } from "vitest"
import type { AgentPr } from "../../src/shared/types.js"
import { branchPrText, branchPrView, showSignInHint } from "../../web/src/branchPr.js"

const folder = { repo: "shop", branch: "feat/cart", isWorktree: true }
const pr: AgentPr = { number: 12, title: "Fix cart", url: "https://github.com/acme/shop/pull/12", isDraft: false }

test("branchPrView: branch with its PR link", () => {
  const view = branchPrView({ gone: false, folder, pr })
  expect(view).toEqual({ branch: "feat/cart", pr: { label: "PR #12", url: pr.url, title: "Fix cart" } })
  expect(view && branchPrText(view)).toBe("feat/cart · PR #12")
  expect(branchPrView({ gone: false, folder, pr: { ...pr, isDraft: true } })?.pr).toMatchObject({ label: "PR #12 (draft)" })
})

test("branchPrView: no PR yet, or just the branch while not known", () => {
  const none = branchPrView({ gone: false, folder, pr: null })
  expect(none && branchPrText(none)).toBe("feat/cart · no PR yet")
  const unknown = branchPrView({ gone: false, folder })
  expect(unknown && branchPrText(unknown)).toBe("feat/cart")
})

test("branchPrView: never links anything but a GitHub PR url", () => {
  expect(branchPrView({ gone: false, folder, pr: { ...pr, url: "javascript:alert(1)" } })?.pr).toBeNull()
  expect(branchPrView({ gone: false, folder, pr: { ...pr, url: "https://evil.test/acme/shop/pull/12" } })?.pr).toBeNull()
})

test("branchPrView: nothing without a branch or for a closed agent", () => {
  expect(branchPrView({ gone: false, folder: null })).toBeNull()
  expect(branchPrView({ gone: false, folder: { ...folder, branch: null } })).toBeNull()
  expect(branchPrView({ gone: true, folder, pr })).toBeNull()
})

test("showSignInHint: only when signed out and someone is on a branch", () => {
  expect(showSignInHint(true, [{ gone: false, folder }])).toBe(true)
  expect(showSignInHint(true, [{ gone: false, folder: null }])).toBe(false)
  expect(showSignInHint(false, [{ gone: false, folder }])).toBe(false)
  expect(showSignInHint(undefined, [{ gone: false, folder }])).toBe(false)
})
