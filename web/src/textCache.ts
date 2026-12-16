import { chipRow, type RowChip } from "./chipRow.js"
import { parseRichText, previewPlainText, type Block } from "./richText.js"
import { previewLinks } from "./htmlPreview.js"
import { findHtmlLinks, findImageLinks, findMdLinks, type HtmlLink } from "./localPaths.js"
import { localImagePaths } from "./localImagePaths.js"
import { mdChipPaths } from "./mdPreview.js"

// Messages never change, so a parse is kept per message id; the text check guards against reuse of an id.
const MAX_ENTRIES = 5000

type Entry<T> = { text: string; value: T }

const blocks = new Map<string, Entry<Block[]>>()
const previews = new Map<string, Entry<string>>()
const buttons = new Map<string, Entry<RowChip[]>>()
const pages = new Map<string, Entry<HtmlLink[]>>()
const mdFiles = new Map<string, Entry<string[]>>()
const pictures = new Map<string, Entry<string[]>>()

function remember<T>(cache: Map<string, Entry<T>>, key: string, text: string, make: (text: string) => T): T {
  const hit = cache.get(key)
  if (hit !== undefined && hit.text === text) return hit.value
  if (cache.size >= MAX_ENTRIES) cache.clear()
  const value = make(text)
  cache.set(key, { text, value })
  return value
}

export function blocksFor(id: string, text: string, preview: boolean): Block[] {
  return remember(blocks, `${preview ? "cut" : "full"}:${id}`, text, (source) => parseRichText(source, { preview }))
}

export function plainPreviewFor(id: string, text: string): string {
  return remember(previews, id, text, previewPlainText)
}

export function htmlLinksFor(id: string, text: string): HtmlLink[] {
  return remember(pages, id, text, (source) => previewLinks(findHtmlLinks(source)))
}

export function mdPathsFor(id: string, text: string): string[] {
  return remember(mdFiles, id, text, (source) => mdChipPaths(findMdLinks(source)))
}

// The local pictures a reply names, to show as thumbnails; none in the owner's own message.
export function localImagesFor(id: string, text: string, fromOwner: boolean): string[] {
  return remember(pictures, id, text, (source) => localImagePaths(findImageLinks(source), fromOwner))
}

// The chips under a bubble: only links the text does not already show.
export function linkButtonsFor(id: string, text: string, preview: boolean): RowChip[] {
  return remember(buttons, `${preview ? "cut" : "full"}:${id}`, text, (source) => chipRow(blocksFor(id, source, preview)))
}
