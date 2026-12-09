import { isRecord } from "./guards.js"

export interface SpaceLink {
  label: string
  url: string
}

// A space's topic line and links, kept by the app.
export interface SpaceAbout {
  topic: string
  links: SpaceLink[]
}

export const MAX_TOPIC = 200
export const MAX_LINKS = 12
export const MAX_LINK_LABEL = 40
export const MAX_LINK_URL = 2000
export const EMPTY_ABOUT: SpaceAbout = { topic: "", links: [] }

export type AboutError = "bad_body" | "bad_topic" | "too_many_links" | "bad_label" | "bad_url"
export type AboutCheck = { ok: true; about: SpaceAbout } | { ok: false; error: AboutError; index?: number }

// One line: control characters and runs of white space become one space.
function oneLine(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim()
}

// Got6's status text for the topic: one line, at most MAX_TOPIC characters.
export function cleanStatus(text: string): string {
  const line = oneLine(text)
  return line.length <= MAX_TOPIC ? line : `${line.slice(0, MAX_TOPIC - 1).trimEnd()}…`
}

// http(s) only, so a link can never run script or open a local file.
export function checkLinkUrl(raw: string): string | null {
  const text = raw.trim()
  if (text === "" || text.length > MAX_LINK_URL) return null
  let parsed: URL
  try {
    parsed = new URL(text)
  } catch {
    return null
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null
  return parsed.href.length <= MAX_LINK_URL ? parsed.href : null
}

// The shape of a local design page link: an absolute .html/.htm path (drive letter or "/"), no UNC, no stream, no control characters.
// Shape only; the server checks the file against the preview rules when it is saved and again when it is opened.
export function isLocalPagePath(raw: string): boolean {
  const text = raw.trim()
  if (text === "" || text.length > MAX_LINK_URL || /[\u0000-\u001f\u007f]/.test(text)) return false
  if (!/\.html?$/i.test(text) || /^(\\\\|\/\/)/.test(text)) return false
  if (/^[A-Za-z]:[\\/]/.test(text)) return !text.slice(2).includes(":")
  return text.startsWith("/")
}

// An http(s) URL (normalised) or a local page path (as given), else null.
export function checkLinkTarget(raw: string): string | null {
  return checkLinkUrl(raw) ?? (isLocalPagePath(raw) ? raw.trim() : null)
}

export function checkSpaceAbout(input: unknown): AboutCheck {
  if (!isRecord(input) || typeof input.topic !== "string" || !Array.isArray(input.links)) return { ok: false, error: "bad_body" }
  const topic = oneLine(input.topic)
  if (topic.length > MAX_TOPIC) return { ok: false, error: "bad_topic" }
  if (input.links.length > MAX_LINKS) return { ok: false, error: "too_many_links" }
  const links: SpaceLink[] = []
  for (const [index, link] of input.links.entries()) {
    if (!isRecord(link) || typeof link.label !== "string" || typeof link.url !== "string") return { ok: false, error: "bad_body", index }
    const label = oneLine(link.label)
    if (label.length > MAX_LINK_LABEL) return { ok: false, error: "bad_label", index }
    const url = checkLinkTarget(link.url)
    if (url === null) return { ok: false, error: "bad_url", index }
    links.push({ label, url })
  }
  return { ok: true, about: { topic, links } }
}

export function isEmptyAbout(about: SpaceAbout): boolean {
  return about.topic === "" && about.links.length === 0
}
