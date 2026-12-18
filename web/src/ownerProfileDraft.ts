import type { OwnerProfile, OwnerProfilePatch } from "../../src/shared/ownerProfile.js"

// The form's text fields; a length of "" is no preference.
export type OwnerDraft = OwnerProfile

// Only the fields that differ from what is saved, so Save stays off until something changed.
export function ownerDraftPatch(saved: OwnerProfile, draft: OwnerDraft): OwnerProfilePatch {
  const patch: OwnerProfilePatch = {}
  if (draft.name.trim() !== saved.name) patch.name = draft.name
  if (draft.length !== saved.length) patch.length = draft.length
  if (draft.tone.trim() !== saved.tone) patch.tone = draft.tone
  if (draft.projects.trim() !== saved.projects) patch.projects = draft.projects
  if (draft.timezone.trim() !== saved.timezone) patch.timezone = draft.timezone.trim()
  return patch
}
