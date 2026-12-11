import { describe, expect, it } from "vitest"
import { redactReportText } from "../../src/server/core/reportRedact.js"

const FAKE = "A1b2C3d4E5f6G7h8I9j0K1l2M3n4"

describe("redactReportText", () => {
  it.each([
    ["GitHub personal token", `token ghp_${FAKE}`],
    ["GitHub oauth token", `gho_${FAKE} used`],
    ["GitHub fine-grained token", `github_pat_${FAKE}_${FAKE}`],
    ["OpenAI key", `key sk-${FAKE}`],
    ["Anthropic key", `key sk-ant-api03-${FAKE}-AA`],
    ["AWS access key", "id AKIAABCDEFGHIJKLMNOP end"],
  ])("hides a %s", (_name, text) => {
    const out = redactReportText(text)
    expect(out).toContain("[hidden]")
    expect(out).not.toMatch(/ghp_|gho_|github_pat_|sk-|AKIA/)
  })

  it("hides Bearer and Basic values", () => {
    expect(redactReportText("Authorization: Bearer abc.def-ghi_jkl123456")).toBe("Authorization: Bearer [hidden]")
    expect(redactReportText("Authorization: Basic dXNlcjpwYXNzd29yZDEyMw==")).toBe("Authorization: Basic [hidden]")
  })

  it("hides password= and token= pairs, keeping the name", () => {
    expect(redactReportText("password=hunter2 and token=abc123")).toBe("password=[hidden] and token=[hidden]")
    expect(redactReportText("GITHUB_TOKEN=xyz")).toBe("GITHUB_TOKEN=[hidden]")
  })

  it("hides plain key/value secrets, = and :, in lines and URLs", () => {
    expect(redactReportText("secret: s3cr3t")).toBe("secret: [hidden]")
    expect(redactReportText("db_password: 'hunter 2'")).toBe("db_password: '[hidden]'")
    expect(redactReportText("token: abc123, ok")).toBe("token: [hidden], ok")
    expect(redactReportText("GET /x?token=abc123&a=1")).toBe("GET /x?token=[hidden]&a=1")
    expect(redactReportText("[warn] connect password=hunter2 failed")).toBe("[warn] connect password=[hidden] failed")
    const once = redactReportText("secret: s3cr3t")
    expect(redactReportText(once)).toBe(once)
  })

  it("hides secret values in JSON", () => {
    expect(redactReportText('{"apiKey": "abc", "name": "x"}')).toBe('{"apiKey": "[hidden]", "name": "x"}')
  })

  it("hides long hex and long random base64", () => {
    expect(redactReportText(`id ${"a1".repeat(20)} end`)).toBe("id [hidden] end")
    expect(redactReportText(`k ${FAKE}${FAKE}`)).toBe("k [hidden]")
  })

  it("keeps short hex, plain words and long plain paths", () => {
    expect(redactReportText("build 3f9a1c2d4e5f ok")).toBe("build 3f9a1c2d4e5f ok")
    expect(redactReportText("a-very-long-plain-descriptive-sentence-without-digits-at-all")).toContain("descriptive")
    expect(redactReportText("src/server/leadDeskRoutes/someVeryLongFolderNameWithoutDigitsHere/file")).toContain("someVeryLong")
  })

  it("replaces emails", () => {
    expect(redactReportText("mail jane.doe+x@example.co.uk now")).toBe("mail [email] now")
  })

  it("turns home paths into ~", () => {
    expect(redactReportText("C:\\Users\\jane\\Got6\\a.log")).toBe("~\\Got6\\a.log")
    expect(redactReportText("c:/Users/jane/x")).toBe("~/x")
    expect(redactReportText('{"p":"C:\\\\Users\\\\jane\\\\x"}')).toBe('{"p":"~\\\\x"}')
    expect(redactReportText("/Users/jane/work")).toBe("~/work")
    expect(redactReportText("open /home/jane/.got6/x")).toBe("open ~/.got6/x")
  })

  it("leaves other paths alone", () => {
    expect(redactReportText("/usr/lib/home/x and C:\\Program Files\\Got6")).toBe("/usr/lib/home/x and C:\\Program Files\\Got6")
  })

  it("is safe to run twice", () => {
    const once = redactReportText(`jane@x.io C:\\Users\\jane\\a password=pw ghp_${FAKE}`)
    expect(redactReportText(once)).toBe(once)
  })

  it("leaves empty text empty", () => {
    expect(redactReportText("")).toBe("")
  })
})
