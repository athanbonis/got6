import { defaultAvatarId, INITIALS_CHOICE, type AvatarChoice, type AvatarId } from "../../src/shared/avatars.js"

// Dark enough for white initials at 4.5:1 or better, so the same colours work in both themes.
export const AVATAR_PALETTE: readonly string[] = [
  "#1d4ed8",
  "#047857",
  "#b91c1c",
  "#7e22ce",
  "#a16207",
  "#0e7490",
  "#be185d",
  "#4d7c0f",
]

export const AVATAR_INK = "#ffffff"

const WORD_SPLIT = /[\s\-_.]+/

export function initials(name: string): string {
  const words = name.split(WORD_SPLIT).filter((word) => word !== "")
  if (words.length === 0) return "?"
  return words
    .slice(0, 2)
    .map((word) => Array.from(word)[0].toUpperCase())
    .join("")
}

export function paletteIndex(name: string): number {
  let hash = 0
  for (const char of name) hash = (Math.imul(hash, 31) + (char.codePointAt(0) ?? 0)) >>> 0
  return hash % AVATAR_PALETTE.length
}

// Each picture's backdrop, from the same palette, so the light faces read in both themes.
export const AVATAR_BACKGROUNDS: Readonly<Record<AvatarId, string>> = {
  robot: "#0e7490",
  visor: "#7e22ce",
  blob: "#be185d",
  ghost: "#1d4ed8",
  cat: "#4d7c0f",
  fox: "#1d4ed8",
  owl: "#7e22ce",
  frog: "#a16207",
  bear: "#047857",
  bunny: "#b91c1c",
  penguin: "#0e7490",
  chick: "#be185d",
  fish: "#a16207",
  octopus: "#047857",
  mushroom: "#4d7c0f",
  cactus: "#b91c1c",
  cyclops: "#be185d",
  horns: "#0e7490",
  star: "#7e22ce",
  cloud: "#1d4ed8",
  moon: "#047857",
  planet: "#b91c1c",
  turtle: "#7e22ce",
  cube: "#a16207",
}

// The picture to show, or null for initials. Agents default to a face from their name; I default to initials.
export function shownAvatar(name: string, choice: AvatarChoice | null, me: boolean): AvatarId | null {
  if (choice === INITIALS_CHOICE) return null
  if (choice !== null) return choice
  return me ? null : defaultAvatarId(name)
}
