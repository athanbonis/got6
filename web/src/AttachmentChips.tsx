import { formatSize, middleTruncate, type Attachment } from "./attachments.js"

export function AttachmentChips({ items, onRemove }: { items: readonly Attachment[]; onRemove: (key: string) => void }) {
  if (items.length === 0) return null
  return (
    <ul className="attachments" aria-label="Attached files">
      {items.map((item, index) => (
        <li key={item.key} className={`attachment ${item.status}`}>
          {item.preview === "" ? (
            <span className="msg-image placeholder small" title={item.name}>
              {middleTruncate(item.name || "File")} · {formatSize(item.size)}
            </span>
          ) : (
            <img src={item.preview} alt={`Attached image ${index + 1}`} />
          )}
          {item.status === "uploading" && <span className="attachment-state small">Uploading…</span>}
          {item.status === "failed" && (
            <span className="attachment-state error small" role="alert">
              {item.error}
            </span>
          )}
          <button type="button" className="icon-btn attachment-remove" aria-label={`Remove attachment ${index + 1}`} title="Remove" onClick={() => onRemove(item.key)}>
            ×
          </button>
        </li>
      ))}
    </ul>
  )
}
