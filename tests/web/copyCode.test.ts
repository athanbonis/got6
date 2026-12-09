import { describe, expect, test } from "vitest"
import { codeToCopy, copyHint, copyStatus, isMultilineCode } from "../../web/src/copyCode.js"
import { parseRichText } from "../../web/src/richText.js"

describe("codeToCopy", () => {
  test("keeps the code exactly, spaces and blank lines too", () => {
    expect(codeToCopy("  pnpm test\n\n  pnpm build  ")).toBe("  pnpm test\n\n  pnpm build  ")
  })

  test("makes Windows line breaks plain", () => {
    expect(codeToCopy("a\r\nb\rc")).toBe("a\nb\nc")
  })

  test("drops the fences when the whole text is one fenced block", () => {
    expect(codeToCopy("```bash\npnpm install\npnpm test\n```")).toBe("pnpm install\npnpm test")
    expect(codeToCopy("```\nls\n```\n")).toBe("ls")
  })

  test("leaves fences that are only part of the text", () => {
    expect(codeToCopy("run:\n```\nls\n```")).toBe("run:\n```\nls\n```")
  })

  test("a fenced block in a message copies without the fences", () => {
    const [block] = parseRichText("```ts\nconst a = 1\n  return a\n```")
    expect(block.kind === "code" && codeToCopy(block.text)).toBe("const a = 1\n  return a")
  })
})

describe("isMultilineCode", () => {
  test("only code over several lines", () => {
    expect(isMultilineCode("pnpm test")).toBe(false)
    expect(isMultilineCode("cd web\npnpm test")).toBe(true)
    expect(isMultilineCode("pnpm test\n")).toBe(false)
  })
})

describe("copy status", () => {
  test("says Copied, or how to copy by hand", () => {
    expect(copyStatus("idle", "Win32")).toBe("")
    expect(copyStatus("copied", "Win32")).toBe("Copied")
    expect(copyStatus("failed", "Win32")).toBe("Press Ctrl+C")
    expect(copyHint("MacIntel")).toBe("Press ⌘C")
  })
})
