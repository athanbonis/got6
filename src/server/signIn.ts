import type { SignIn } from "./sessionGate.js"

export interface SignInDeps {
  // The sign-in URL for a one-time key; null until the server listens.
  url(key: string): string | null
  openBrowser(url: string): void
  // The server's own console: the owner's terminal.
  print(line: string): void
  now?: () => Date
}

// Where `got6 open` links go: only the browser. Every request and every use is logged, never the key.
export function createSignIn(deps: SignInDeps): SignIn {
  const at = (): string => (deps.now ?? (() => new Date()))().toLocaleTimeString()
  return {
    deliver(key) {
      const url = deps.url(key)
      if (url === null) return
      deps.print(`${at()} Sign-in asked for (got6 open); opening the browser.`)
      deps.openBrowser(url)
    },
    used() {
      deps.print(`${at()} Signed in with a one-time link.`)
    },
  }
}
