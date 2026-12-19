import { useCallback, useEffect, useRef, useState } from "react"
import { uploadImage } from "./api.js"
import { isHandheld } from "./phoneScreen.js"
import { asJpeg, needsJpeg } from "./photoUpload.js"
import { capText, fileKindFor, markFailed, rememberFile, markReady, precheck, roomFor, UPLOAD_ERRORS, without, type Attachment } from "./attachments.js"

export interface Attachments {
  items: Attachment[]
  // Returns a notice for files left out, or null.
  add: (files: readonly File[]) => string | null
  remove: (keys: readonly string[]) => void
}

let nextKey = 0

// Each image uploads as soon as it is added; its preview is a local URL freed on removal.
export function useAttachments(): Attachments {
  const [items, setItems] = useState<Attachment[]>([])
  const current = useRef(items)
  current.current = items

  useEffect(
    () => () => {
      for (const item of current.current) if (item.preview !== "") URL.revokeObjectURL(item.preview)
    },
    [],
  )

  const add = useCallback((files: readonly File[]): string | null => {
    const room = roomFor(current.current, files.length)
    const notices: string[] = []
    const added: Attachment[] = []
    for (const file of files.slice(0, room)) {
      const convert = isHandheld() && fileKindFor(file) === null && needsJpeg(file)
      const problem = convert ? null : precheck(file)
      if (problem !== null) {
        notices.push(`${file.name || "That file"}: ${UPLOAD_ERRORS[problem]}`)
        continue
      }
      const key = `image-${nextKey++}`
      const as = fileKindFor(file) ?? undefined
      added.push({ key, name: file.name, preview: as !== undefined ? "" : URL.createObjectURL(file), size: file.size, status: "uploading" })
      void (async () => {
        const photo = convert ? await asJpeg(file) : file
        const result = photo === null ? { ok: false as const, error: precheck(file) ?? ("failed" as const) } : await uploadImage(photo, as)
        if (result.ok && as !== undefined) rememberFile(result.id, file.name, file.size)
        setItems((list) => (result.ok ? markReady(list, key, result.id) : markFailed(list, key, UPLOAD_ERRORS[result.error])))
      })()
    }
    if (files.length > room) notices.push(capText())
    // Kept in step at once, so a second add in the same event sees these.
    current.current = [...current.current, ...added]
    setItems((list) => [...list, ...added])
    return notices.length > 0 ? notices.join(" ") : null
  }, [])

  const remove = useCallback((keys: readonly string[]): void => {
    for (const item of current.current) if (keys.includes(item.key) && item.preview !== "") URL.revokeObjectURL(item.preview)
    setItems((list) => without(list, keys))
  }, [])

  return { items, add, remove }
}
