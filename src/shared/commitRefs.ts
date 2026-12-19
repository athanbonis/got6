// What a bare commit hash in a message looks like, shared by the web (which finds candidates) and the server (which checks them).

export const MAX_COMMIT_CHECKS = 20
// Lower-case hex only, as git prints it.
export const COMMIT_HASH = /^[0-9a-f]{7,40}$/

// A candidate needs a digit and a letter: "deadbeef" and "1234567" are words and numbers until a repo proves otherwise.
export function looksLikeCommit(text: string): boolean {
  return COMMIT_HASH.test(text) && /\d/.test(text) && /[a-f]/.test(text)
}
