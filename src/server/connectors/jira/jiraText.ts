import { isRecord } from "../../../shared/guards.js"

// Jira's JSON as short plain text for an agent: one line per issue, ADF bodies flattened, long text cut and marked.

export const BODY_LIMIT = 2000
export const COMMENT_LIMIT = 800

export function cut(text: string, limit: number): string {
  const flat = text.replace(/\n{3,}/g, "\n\n").trim()
  return flat.length <= limit ? flat : `${flat.slice(0, limit).trimEnd()}… [cut, ${flat.length - limit} more characters]`
}

// Atlassian Document Format to text. Unknown nodes keep their children's text.
export function adfToText(node: unknown): string {
  if (typeof node === "string") return node
  if (!isRecord(node)) return ""
  const kids = Array.isArray(node.content) ? node.content : []
  const inner = (): string => kids.map(adfToText).join("")
  const attrs = isRecord(node.attrs) ? node.attrs : {}
  switch (node.type) {
    case "text":
      return typeof node.text === "string" ? node.text : ""
    case "hardBreak":
      return "\n"
    case "mention":
      return typeof attrs.text === "string" ? attrs.text : "@someone"
    case "emoji":
      return typeof attrs.text === "string" ? attrs.text : typeof attrs.shortName === "string" ? attrs.shortName : ""
    case "inlineCard":
      return typeof attrs.url === "string" ? attrs.url : ""
    case "media":
    case "mediaSingle":
    case "mediaGroup":
      return kids.length > 0 ? inner() : "[attachment]"
    case "listItem":
      return `- ${kids.map(adfToText).join("").replace(/\n+$/, "")}\n`
    case "paragraph":
    case "heading":
    case "codeBlock":
    case "blockquote":
    case "panel":
    case "bulletList":
    case "orderedList":
    case "tableRow":
      return `${inner().replace(/\n+$/, "")}\n`
    case "tableCell":
    case "tableHeader":
      return `${inner().replace(/\n+/g, " ").trim()} | `
    default:
      return inner()
  }
}

const str = (value: unknown): string => (typeof value === "string" ? value : "")
const nameOf = (value: unknown): string => (isRecord(value) ? str(value.displayName) : "")
const day = (value: unknown): string => str(value).slice(0, 10)

function fieldsOf(issue: unknown): { key: string; fields: Record<string, unknown> } | null {
  if (!isRecord(issue) || typeof issue.key !== "string") return null
  return { key: issue.key, fields: isRecord(issue.fields) ? issue.fields : {} }
}

// KEY [Status] Summary (assignee, updated YYYY-MM-DD)
export function issueLine(issue: unknown): string | null {
  const found = fieldsOf(issue)
  if (found === null) return null
  const { key, fields } = found
  const status = isRecord(fields.status) ? str(fields.status.name) : ""
  const assignee = nameOf(fields.assignee) || "unassigned"
  return `${key} [${status || "?"}] ${cut(str(fields.summary), 200)} (${assignee}, ${day(fields.updated) || "?"})`
}

export function searchText(body: unknown, max: number): string {
  const issues = isRecord(body) && Array.isArray(body.issues) ? body.issues : []
  const lines = issues.map(issueLine).filter((line): line is string => line !== null)
  if (lines.length === 0) return "No issues found."
  const more = isRecord(body) && (body.isLast === false || typeof body.nextPageToken === "string") ? `\n(more results exist; narrow the JQL; showing ${lines.length})` : lines.length >= max ? `\n(showing the first ${max})` : ""
  return `${lines.join("\n")}${more}`
}

export function issueText(issue: unknown): string | null {
  const found = fieldsOf(issue)
  const line = issueLine(issue)
  if (found === null || line === null) return null
  const { fields } = found
  const type = isRecord(fields.issuetype) ? str(fields.issuetype.name) : ""
  const priority = isRecord(fields.priority) ? str(fields.priority.name) : ""
  const labels = Array.isArray(fields.labels) ? fields.labels.filter((label): label is string => typeof label === "string") : []
  const meta = [type && `type: ${type}`, priority && `priority: ${priority}`, nameOf(fields.reporter) && `reporter: ${nameOf(fields.reporter)}`, labels.length > 0 && `labels: ${labels.join(", ")}`].filter((part) => part !== false && part !== "")
  const description = cut(adfToText(fields.description), BODY_LIMIT)
  return [line, ...(meta.length > 0 ? [meta.join("; ")] : []), ...(description === "" ? [] : ["", description])].join("\n")
}

export function commentsText(body: unknown, max: number): string {
  const comments = isRecord(body) && Array.isArray(body.comments) ? body.comments : []
  const lines = comments.flatMap((comment) => {
    if (!isRecord(comment)) return []
    return [`${nameOf(comment.author) || "someone"}, ${day(comment.created) || "?"}: ${cut(adfToText(comment.body), COMMENT_LIMIT)}`]
  })
  if (lines.length === 0) return "No comments."
  const total = isRecord(body) && typeof body.total === "number" ? body.total : lines.length
  return `${lines.join("\n---\n")}${total > lines.length ? `\n(showing the newest ${lines.length} of ${total})` : ""}`
}

