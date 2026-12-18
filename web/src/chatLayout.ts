const BOTTOM_SLACK_PX = 4
// Older messages start loading this close to the end, before the reader reaches it.
const TOP_SLACK_PX = 80
const COMPOSER_MAX_SHARE = 0.4
// Phones keep more of the short screen for the conversation.
const COMPACT_COMPOSER_MAX_SHARE = 0.25
// About three lines of the conversation stay in sight above a growing box in a chat window.
const FEED_KEEP_PX = 80

export function isAtBottom({ scrollTop, scrollHeight, clientHeight }: { scrollTop: number; scrollHeight: number; clientHeight: number }): boolean {
  return scrollHeight - scrollTop - clientHeight <= BOTTOM_SLACK_PX
}

export function isNearTop({ scrollTop }: { scrollTop: number }): boolean {
  return scrollTop <= TOP_SLACK_PX
}

export function isNearBottom({ scrollTop, scrollHeight, clientHeight }: { scrollTop: number; scrollHeight: number; clientHeight: number }): boolean {
  return scrollHeight - scrollTop - clientHeight <= TOP_SLACK_PX
}

// Nothing to scroll means older messages can only come in without a scroll; a hidden feed has no size.
export function needsMoreToScroll({ scrollHeight, clientHeight }: { scrollHeight: number; clientHeight: number }): boolean {
  return clientHeight > 0 && scrollHeight <= clientHeight + BOTTOM_SLACK_PX
}

// `room`, when given, is the most the box may grow to without pushing anything out of its window.
// `lineHeight`, when given, makes a full box end on a whole line, so the line being typed is never cut.
export function composerHeight({
  contentHeight,
  minHeight,
  windowHeight,
  compact = false,
  room = Number.POSITIVE_INFINITY,
  lineHeight = 0,
}: {
  contentHeight: number
  minHeight: number
  windowHeight: number
  compact?: boolean
  room?: number
  lineHeight?: number
}): {
  height: number
  scrolls: boolean
} {
  const share = Math.floor(windowHeight * (compact ? COMPACT_COMPOSER_MAX_SHARE : COMPOSER_MAX_SHARE))
  const cap = Math.max(minHeight, Math.min(share, Math.floor(room)))
  const max = lineHeight > 0 && contentHeight > cap ? Math.max(minHeight, Math.floor(cap / lineHeight) * lineHeight) : cap
  return { height: Math.min(Math.max(contentHeight, minHeight), max), scrolls: contentHeight > max }
}

// Where a full box scrolls to so the caret line shows: the bottom, when the caret is at the end and not already there.
export function caretScrollTop({
  atEnd,
  scrolls,
  scrollTop,
  scrollHeight,
  clientHeight,
}: {
  atEnd: boolean
  scrolls: boolean
  scrollTop: number
  scrollHeight: number
  clientHeight: number
}): number | null {
  if (!atEnd || !scrolls) return null
  const bottom = Math.max(0, scrollHeight - clientHeight)
  return bottom - scrollTop <= 1 ? null : bottom
}

// A chat window has a fixed height: the box can only take what the conversation gives up, and a few lines of it stay.
export function chatWindowRoom({ boxHeight, feedHeight }: { boxHeight: number; feedHeight: number }): number {
  return boxHeight + feedHeight - FEED_KEEP_PX
}

// Gives a trailing new line its own line in the highlight, as the box shows it. Only then: after a space at the
// end of a full line it would wrap onto a line of its own that the box does not have.
export function highlightTail(text: string): string {
  return text.endsWith("\n") ? "​" : ""
}

// touch: focus would bring up the on-screen keyboard over the chat just opened.
export function composerTakesFocus({ dialogOpen, keptInSidebar, touch = false }: { dialogOpen: boolean; keptInSidebar: boolean; touch?: boolean }): boolean {
  return !dialogOpen && !keptInSidebar && !touch
}
