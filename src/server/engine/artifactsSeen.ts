// What the latest agent run that asked for claude.ai artifacts reported, per kind, while Got6 runs: true when the
// artifacts server loaded, false when it did not. Settings shows the kind's reason from it. Agent-neutral.
const seen = new Map<string, boolean>()

export function noteArtifactsSeen(kind: string, on: boolean): void {
  seen.set(kind, on)
}

export function artifactsSeen(kind: string): boolean | null {
  return seen.get(kind) ?? null
}

// Why the kind's agents have no artifacts now, in plain words; null when they get them (or nothing says otherwise).
export function artifactsOffNow(reason: string | null, seenOn: boolean | null, missingNote: string): string | null {
  if (reason !== null) return reason
  return seenOn === false ? missingNote : null
}
