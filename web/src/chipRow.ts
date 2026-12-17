import { linkInfo, type LinkInfo } from "../../src/shared/linkKinds.js"
import { linkButtons, type LinkButton } from "./linkKinds.js"
import type { Block, Inline } from "./richText.js"

// A chip under a bubble: always a label (with the brand mark where there is one), never a bare icon.
export interface RowChip extends LinkButton {
  text: string
}

interface Shown {
  // Every bare URL in the text, normalised: it already shows inline as its own chip.
  urls: Set<string>
  // The words on screen, to find a PR number, commit or ticket key written out.
  text: string[]
}

function inlineShown(content: Inline[], shown: Shown): void {
  for (const node of content) {
    switch (node.kind) {
      case "text":
      case "code":
        shown.text.push(node.text)
        break
      case "path":
        shown.text.push(node.path)
        break
      case "url":
        shown.urls.add(sameLink(node.url))
        break
      case "link":
        // A labelled link shows its label, not where it goes.
        inlineShown(node.children, shown)
        break
      case "bold":
      case "italic":
      case "strike":
        inlineShown(node.children, shown)
        break
      case "mention":
        break
      default:
        node satisfies never
    }
  }
}

function blockShown(block: Block, shown: Shown): void {
  switch (block.kind) {
    case "paragraph":
    case "heading":
    case "bullet":
    case "quote":
    case "numbered":
      inlineShown(block.content, shown)
      break
    case "table":
      for (const row of [block.header, ...block.rows]) for (const cell of row) inlineShown(cell, shown)
      break
    case "code":
      shown.text.push(block.text)
      break
    case "blank":
      break
    default:
      block satisfies never
  }
}

// One key for every way of writing one link: the known key, else the URL without case in the host, hash or end slash.
export function sameLink(url: string): string {
  const key = linkInfo(url)?.key
  if (key !== undefined && key !== null) return key
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "")
    return `${parsed.protocol}//${host}${parsed.pathname.replace(/\/+$/, "")}${parsed.search}`
  } catch {
    return url
  }
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

// The ref a link stands for, as it would be written in text: "#219", "4f2c9a1", "PAY-1234".
function refPattern(info: LinkInfo): RegExp | null {
  const key = info.key ?? ""
  if (info.kind === "pr" || info.kind === "issue") {
    const number = key.slice(key.lastIndexOf("#") + 1)
    return new RegExp(`(?<![\\w#])#${escape(number)}(?!\\d)`)
  }
  if (info.kind === "commit") {
    const sha = key.slice(key.lastIndexOf("@") + 1)
    return new RegExp(`(?<![0-9a-z])${escape(sha)}[0-9a-f]*(?![0-9a-z])`, "i")
  }
  if (info.kind === "jira" || info.kind === "linear") return new RegExp(`(?<![\\w-])${escape(info.label)}(?!\\d)`, "i")
  return null
}

// "billing #219", "billing 4f2c9a1"; other links their short name ("PAY-1234", "Slack message").
function chipText(url: string, info: LinkInfo): string {
  if (info.kind === "pr" || info.kind === "issue" || info.kind === "commit") {
    const name = new URL(url).pathname.split("/")[2] ?? info.repo
    const key = info.key ?? ""
    const ref = info.kind === "commit" ? key.slice(key.lastIndexOf("@") + 1) : `#${key.slice(key.lastIndexOf("#") + 1)}`
    return `${name} ${ref}`
  }
  return info.short
}

// Chips for the links the text does not already show: no chip for a bare URL, or for a ref written in the text.
export function chipRow(blocks: Block[]): RowChip[] {
  const shown: Shown = { urls: new Set(), text: [] }
  for (const block of blocks) blockShown(block, shown)
  const text = shown.text.join("\n")
  const seen = new Set<string>()
  const chips: RowChip[] = []
  for (const button of linkButtons(blocks)) {
    const key = sameLink(button.url)
    if (seen.has(key) || shown.urls.has(key)) continue
    seen.add(key)
    const info = linkInfo(button.url)
    if (info === null) continue
    const ref = refPattern(info)
    if (ref !== null && ref.test(text)) continue
    chips.push({ ...button, text: chipText(button.url, info) })
  }
  return chips
}
