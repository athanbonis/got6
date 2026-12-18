import { expect, test } from "vitest"
import { blockedText, duplicateText, fetchedText, isDuplicatesView, mergeable, mergeResultText, oldCopyText, setupSharedNote, sharedWithText, signInNote } from "../../web/src/sharedClones.js"

const group = { github: "acme/api", keep: { id: "a", path: "/g/acme/api" }, duplicates: [{ id: "b", name: "api", path: "/g/projects/api", worktrees: 1, ok: true }, { id: "c", name: "api", path: "/g/x/api", worktrees: 0, ok: false, why: "it has a stash" }] }

test("shared text counts spaces and never names them", () => {
  expect(sharedWithText(0)).toBe("only this space")
  expect(sharedWithText(1)).toBe("shared with 1 other space")
  expect(sharedWithText(3)).toBe("shared with 3 other spaces")
  expect(setupSharedNote(0)).toBeNull()
  expect(setupSharedNote(1)).toBe("Applies to this space and 1 other.")
  expect(setupSharedNote(4)).toBe("Applies to this space and 4 others.")
})

test("fetched text is plain", () => {
  const now = 10 * 24 * 3_600_000
  expect(fetchedText(undefined, now)).toBe("not fetched yet")
  expect(fetchedText(now - 1000, now)).toBe("fetched just now")
  expect(fetchedText(now - 5 * 60_000, now)).toBe("fetched 5 min ago")
  expect(fetchedText(now - 3 * 3_600_000, now)).toBe("fetched 3 h ago")
  expect(fetchedText(now - 2 * 24 * 3_600_000, now)).toBe("fetched 2 d ago")
})

test("the duplicates answer is checked", () => {
  expect(isDuplicatesView({ groups: [group], oldCopies: [{ path: "/p", at: 1, remind: false }] })).toBe(true)
  expect(isDuplicatesView({ groups: [{ github: "a" }], oldCopies: [] })).toBe(false)
  expect(isDuplicatesView(null)).toBe(false)
})

test("banner, blockers and result texts", () => {
  expect(duplicateText(group)).toContain("cloned 3 times")
  expect(mergeable(group)).toBe(true)
  expect(mergeable({ ...group, duplicates: [group.duplicates[1]!] })).toBe(false)
  expect(blockedText(group)).toEqual(["/g/x/api: it has a stash"])
  expect(mergeResultText({ moved: ["ada", "bob"], failed: ["cy"], blocked: [] })).toBe("2 worktrees moved; cy kept in the old copy.")
  expect(mergeResultText({ moved: [], failed: [], blocked: [{ path: "p", why: "w" }] })).toBe("Merged; 1 not merged.")
  expect(oldCopyText("/p")).toContain("delete it yourself")
})

test("one sign-in line for the panel, only when a clone needs it", () => {
  expect(signInNote([])).toBeNull()
  expect(signInNote([{}, { needsSignIn: undefined }])).toBeNull()
  expect(signInNote([{}, { needsSignIn: true }, { needsSignIn: true }])).toBe("Couldn't fetch: sign in to GitHub")
})
