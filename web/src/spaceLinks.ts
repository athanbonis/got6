import { checkLinkUrl, checkSpaceAbout, MAX_LINK_LABEL, MAX_LINKS, MAX_TOPIC, type AboutError, type SpaceAbout, type SpaceLink } from "../../src/shared/spaceAbout.js"
import { SIGNED_OUT_TEXT } from "../../src/shared/signedOut.js"
import type { AboutSaveError, AboutSaveResult } from "./api.js"
import { STANDUP_BUSY_TEXT } from "./standup.js"
import { linkKind, type LinkBrand } from "./linkBrand.js"
import { classifyLink, linkAccessibleName, type LinkKind } from "../../src/shared/linkKinds.js"

export interface LinkChip {
  href: string
  text: string
  // Accessible name and tooltip.
  name: string
  mark: string
  // GitHub or Slack get their own icon in place of the mark.
  brand: LinkBrand | null
}

const KIND_MARKS: Record<LinkKind, string> = {
  pr: "⇄",
  issue: "◎",
  commit: "◉",
  slack: "#",
  jira: "◆",
  linear: "◇",
  confluence: "¶",
  doc: "▤",
  sheet: "▦",
  slides: "▭",
  "claude-doc": "▤",
}
const OTHER_MARK = "↗"

// Null for a URL the server would not have stored, so a hand-edited file cannot add a bad link.
export function linkChip(link: SpaceLink): LinkChip | null {
  const href = checkLinkUrl(link.url)
  if (href === null) return null
  const known = classifyLink(href)
  const host = new URL(href).hostname
  const text = link.label !== "" ? link.label : (known?.label ?? host)
  return { href, text, name: linkAccessibleName({ label: text, host }), mark: known === null ? OTHER_MARK : KIND_MARKS[known.kind], brand: linkKind(href) }
}

export function aboutErrorText(error: AboutError, index?: number): string {
  const which = index === undefined ? "A link" : `Link ${index + 1}`
  switch (error) {
    case "bad_topic":
      return `The topic can be at most ${MAX_TOPIC} characters.`
    case "too_many_links":
      return `At most ${MAX_LINKS} links.`
    case "bad_label":
      return `${which}: the label can be at most ${MAX_LINK_LABEL} characters.`
    case "bad_url":
      return `${which}: the address must be http(s) or a design page (.html) in a .superpowers\\design folder.`
    case "bad_body":
      return "Something went wrong. Try again."
    default:
      error satisfies never
      return ""
  }
}

// index null adds the link at the end.
export function withLink(links: readonly SpaceLink[], index: number | null, link: SpaceLink): SpaceLink[] {
  return index === null ? [...links, link] : links.map((other, at) => (at === index ? link : other))
}

export function withoutLink(links: readonly SpaceLink[], index: number): SpaceLink[] {
  return links.filter((_, at) => at !== index)
}

export function movedLink(links: readonly SpaceLink[], index: number, delta: -1 | 1): SpaceLink[] {
  const target = index + delta
  if (index < 0 || index >= links.length || target < 0 || target >= links.length) return [...links]
  const next = [...links]
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}

function problemOf(about: SpaceAbout): string | null {
  const checked = checkSpaceAbout(about)
  return checked.ok ? null : aboutErrorText(checked.error, checked.index)
}

export function topicProblem(topic: string): string | null {
  return problemOf({ topic, links: [] })
}

// The same check the server makes, so most mistakes show before saving.
export function linkEditProblem(links: readonly SpaceLink[], index: number | null, link: SpaceLink): string | null {
  return problemOf({ topic: "", links: withLink(links, index, link) })
}

const SAVE_ERRORS: Record<Exclude<AboutSaveError, AboutError>, string> = {
  not_found: "This space is closed.",
  busy: "Something else is in progress. Try again in a moment.",
  standup: STANDUP_BUSY_TEXT,
  save_failed: "Could not save. Try again.",
  network: "Could not reach Got6. Try again.",
  signed_out: SIGNED_OUT_TEXT,
  unknown: "Something went wrong. Try again.",
}

function isAboutError(error: AboutSaveError): error is AboutError {
  return error === "bad_body" || error === "bad_topic" || error === "too_many_links" || error === "bad_label" || error === "bad_url"
}

export function aboutSaveText(result: AboutSaveResult): string | null {
  if (result.ok) return null
  return isAboutError(result.error) ? aboutErrorText(result.error, result.index) : SAVE_ERRORS[result.error]
}

export function chipsShown<T>(chips: readonly T[], max: number): { shown: T[]; more: number } {
  return { shown: chips.slice(0, max), more: Math.max(0, chips.length - max) }
}
