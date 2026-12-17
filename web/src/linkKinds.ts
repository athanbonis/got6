import { classifyLink, type LinkClass } from "../../src/shared/linkKinds.js"
import type { Block, Inline } from "./richText.js"

export interface LinkButton extends LinkClass {
  url: string
}

export const MAX_LINK_BUTTONS = 4

function inlineUrls(content: Inline[], out: string[]): void {
  for (const node of content) {
    switch (node.kind) {
      case "text":
      case "code":
      case "path":
        break
      case "url":
      case "link":
        out.push(node.url)
        break
      case "bold":
      case "italic":
      case "strike":
        inlineUrls(node.children, out)
        break
      case "mention":
        break
      default:
        node satisfies never
    }
  }
}

function blockUrls(block: Block, out: string[]): void {
  switch (block.kind) {
    case "paragraph":
    case "heading":
    case "bullet":
    case "quote":
    case "numbered":
      inlineUrls(block.content, out)
      break
    case "table":
      for (const row of [block.header, ...block.rows]) for (const cell of row) inlineUrls(cell, out)
      break
    case "code":
    case "blank":
      break
    default:
      block satisfies never
  }
}

// One button per classified link, in order, each URL once.
export function linkButtons(blocks: Block[]): LinkButton[] {
  const urls: string[] = []
  for (const block of blocks) blockUrls(block, urls)
  const seen = new Set<string>()
  const buttons: LinkButton[] = []
  for (const url of urls) {
    if (seen.has(url)) continue
    seen.add(url)
    const found = classifyLink(url)
    if (found !== null) buttons.push({ ...found, url })
  }
  return buttons
}

export function visibleLinkButtons<T>(buttons: T[], expanded: boolean): { shown: T[]; hidden: number } {
  if (expanded || buttons.length <= MAX_LINK_BUTTONS) return { shown: buttons, hidden: 0 }
  return { shown: buttons.slice(0, MAX_LINK_BUTTONS), hidden: buttons.length - MAX_LINK_BUTTONS }
}
