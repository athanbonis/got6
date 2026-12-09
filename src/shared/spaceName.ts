export type SpaceNameCheck = { ok: true; name: string } | { ok: false; error: "bad_name" | "name_taken" }

// Starts with a letter or digit: never an option ("-x") or a dot name.
const SPACE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/

export function checkSpaceName(raw: string, existingLabels: readonly string[]): SpaceNameCheck {
  const name = raw.trim()
  if (!SPACE_NAME.test(name)) return { ok: false, error: "bad_name" }
  const lower = name.toLowerCase()
  if (existingLabels.some((label) => label.trim().toLowerCase() === lower)) return { ok: false, error: "name_taken" }
  return { ok: true, name }
}
