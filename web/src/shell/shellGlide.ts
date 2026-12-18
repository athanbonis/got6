import { TAIL_BOX_PX, TAIL_LOOK_PX } from "./shellSizing.js"

// The lead chat's tiny Shell: it breathes centred while a reply is pending; when a reply arrives live it glides to the avatar column and hands over to the real avatar, then the bubble comes in. The decisions are here, pure; useShellGlide.ts does the DOM.

// 450 ms in all: the shell travels for TRAVEL_MS (gentle ease-out), swaps for the real avatar mark in a short aligned crossfade, and only then does the bubble come in, so the shell never crosses its text.
export const GLIDE_MS = 450
export const TRAVEL_MS = 330
export const SWAP_MS = 40
export const GLIDE_EASE = "cubic-bezier(.25,.46,.45,.94)"
// Reduced motion: the shell fades out while the bubble and its avatar fade in; nothing moves.
export const FADE_MS = 220
// The small avatar (22px) and how wide the tail shell is drawn (its 44px look, see shellSizing.ts; the box around it is TAIL_BOX_PX).
export const TINY_SHELL_PX = TAIL_BOX_PX
export const AVATAR_PX = 22
export const SHELL_DRAWN_PX = TAIL_LOOK_PX

export interface GlideMessage {
  id: string
  kind: string
  at: string
}

// What the last committed render knew. shown: the shell was on screen.
export interface GlideSnapshot {
  spaceId: string
  shown: boolean
  ids: ReadonlySet<string>
  newestAt: number
}

export interface Glide {
  kind: "glide" | "fade"
  // The reply the shell turns into the avatar of.
  id: string
}

export function snapshotOf(spaceId: string, shown: boolean, messages: readonly GlideMessage[]): GlideSnapshot {
  let newestAt = 0
  for (const m of messages) newestAt = Math.max(newestAt, Date.parse(m.at) || 0)
  return { spaceId, shown, ids: new Set(messages.map((m) => m.id)), newestAt }
}

// Should the shell become the avatar of a reply that just arrived? Only for a reply that is new since the last render, newer than everything already there (not older history), in the same chat, while the shell was showing, with no glide already running (a second reply just appears). A first render, or one before any messages were loaded, never glides.
export function decideGlide(prev: GlideSnapshot | null, now: { spaceId: string; messages: readonly GlideMessage[]; reduced: boolean; inFlight: boolean }): Glide | null {
  if (prev === null || !prev.shown || now.inFlight) return null
  if (prev.spaceId !== now.spaceId || prev.ids.size === 0) return null
  const fresh = now.messages.find((m) => m.kind === "reply" && !prev.ids.has(m.id) && (Date.parse(m.at) || 0) >= prev.newestAt)
  if (fresh === undefined) return null
  return { kind: now.reduced ? "fade" : "glide", id: fresh.id }
}

// Where each part sits, as fractions of GLIDE_MS: the shell lands at TRAVEL, the avatar and shell swap until SWAP, the bubble then fades in to the end.
export function glideOffsets(): { travel: number; swap: number } {
  return { travel: TRAVEL_MS / GLIDE_MS, swap: (TRAVEL_MS + SWAP_MS) / GLIDE_MS }
}

// How far the shell moves and how much it shrinks to land exactly on the avatar's centre and size.
export function glideMove(from: { x: number; y: number }, avatar: { x: number; y: number }): { dx: number; dy: number; scale: number } {
  return { dx: avatar.x - from.x, dy: avatar.y - from.y, scale: AVATAR_PX / SHELL_DRAWN_PX }
}
