import { Fragment } from "react"
import type { Piece } from "./linkify.js"
import { LinkChip } from "./LinkChip.js"
import { PathLink } from "./PathLink.js"

export function LinkedText({ pieces }: { pieces: Piece[] }) {
  return (
    <>
      {pieces.map((piece, index) => {
        if (piece.kind === "path") return <PathLink key={index} path={piece.path} posix={piece.posix} />
        if (piece.kind === "text") return <Fragment key={index}>{piece.text}</Fragment>
        return <LinkChip key={index} url={piece.url} />
      })}
    </>
  )
}
