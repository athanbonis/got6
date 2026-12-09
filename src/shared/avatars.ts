// Picture avatars an agent can wear; the art lives in the web app.
export const AVATAR_IDS = [
  "robot",
  "visor",
  "blob",
  "ghost",
  "cat",
  "fox",
  "owl",
  "frog",
  "bear",
  "bunny",
  "penguin",
  "chick",
  "fish",
  "octopus",
  "mushroom",
  "cactus",
  "cyclops",
  "horns",
  "star",
  "cloud",
  "moon",
  "planet",
  "turtle",
  "cube",
] as const

export type AvatarId = (typeof AVATAR_IDS)[number]

// Chosen instead of a picture.
export const INITIALS_CHOICE = "initials"

export type AvatarChoice = AvatarId | typeof INITIALS_CHOICE

export function isAvatarId(value: unknown): value is AvatarId {
  return AVATAR_IDS.some((id) => id === value)
}

export function isAvatarChoice(value: unknown): value is AvatarChoice {
  return value === INITIALS_CHOICE || isAvatarId(value)
}

// FNV-1a over the lower-cased name, so the same name always gets the same face.
export function defaultAvatarId(name: string): AvatarId {
  let hash = 0x811c9dc5
  for (const char of name.toLowerCase()) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193) >>> 0
  return AVATAR_IDS[hash % AVATAR_IDS.length]
}
