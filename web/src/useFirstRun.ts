import { useEffect } from "react"
import { fetchSetup } from "./setupApi.js"

// Opens setup once on load when the server says this is a fresh desk or a setup left unfinished.
export function useFirstRun(open: () => void): void {
  useEffect(() => {
    let live = true
    void fetchSetup().then((view) => {
      if (live && view?.show === true) open()
    })
    return () => {
      live = false
    }
  }, [open])
}
