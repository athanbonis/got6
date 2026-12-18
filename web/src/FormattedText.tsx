import { Fragment, useContext, useMemo, type MouseEvent, type ReactNode } from "react"
import { addMentions, MentionsContext, type MentionTarget } from "./agentMentions.js"
import { hashFor } from "./route.js"
import { LinkChip } from "./LinkChip.js"
import { parseRichText, type Block, type Inline } from "./richText.js"
import { blocksFor } from "./textCache.js"
import { PathLink } from "./PathLink.js"
import { plainPaths } from "./plainPaths.js"
import { CodeBlock, InlineCodeBox } from "./CodeBlock.js"
import { isMultilineCode } from "./copyCode.js"
import { HtmlPreviewChip } from "./HtmlPreviewChip.js"
import { artifactLine, pageLine } from "./pageChips.js"
import { ArtifactCardChip } from "./ArtifactView.js"
import { useRefLinks } from "./commitCheck.js"

// A live agent opens its chat (an ordinary click; a new-tab click keeps the address); an ended one is bold only.
function Mention({ name, target }: { name: string; target: MentionTarget | null }) {
  const mentions = useContext(MentionsContext)
  const label = <strong>@{name}</strong>
  if (target === null || mentions === null) return <span className="rt-mention">{label}</span>
  const open = (event: MouseEvent): void => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    mentions.open(target)
  }
  return (
    <a className="rt-mention rt-mention-link" href={hashFor(target)} onClick={open}>
      {label}
    </a>
  )
}

function Nodes({ content }: { content: Inline[] }) {
  return (
    <>
      {content.map((node, index) => {
        switch (node.kind) {
          case "text":
            return <Fragment key={index}>{node.text}</Fragment>
          case "code":
            if (isMultilineCode(node.text)) return <InlineCodeBox key={index} text={node.text} />
            return (
              <code key={index} className="rt-code">
                {node.text}
              </code>
            )
          case "path":
            return (
              <PathLink key={index} path={node.path} posix={node.posix} code={node.code}>
                {node.children && <Nodes content={node.children} />}
              </PathLink>
            )
          case "url":
            return <LinkChip key={index} url={node.url} />
          case "link":
            return (
              <LinkChip key={index} url={node.url} host={node.host}>
                <Nodes content={node.children} />
              </LinkChip>
            )
          case "mention":
            return <Mention key={index} name={node.name} target={node.target} />
          case "bold":
            return (
              <strong key={index}>
                <Nodes content={node.children} />
              </strong>
            )
          case "italic":
            return (
              <em key={index}>
                <Nodes content={node.children} />
              </em>
            )
          case "strike":
            return (
              <s key={index}>
                <Nodes content={node.children} />
              </s>
            )
          default:
            node satisfies never
            return null
        }
      })}
    </>
  )
}

type TableBlock = Extract<Block, { kind: "table" }>

// Wide tables scroll sideways inside their own box.
function TableView({ block }: { block: TableBlock }) {
  const align = (index: number) => block.align[index] ?? undefined
  return (
    <div className="rt-table-wrap">
      <table className="rt-table">
        <thead>
          <tr>
            {block.header.map((cell, index) => (
              <th key={index} style={{ textAlign: align(index) }}>
                <Nodes content={cell} />
              </th>
            ))}
          </tr>
        </thead>
        {block.rows.length > 0 && (
          <tbody>
            {block.rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, index) => (
                  <td key={index} style={{ textAlign: align(index) }}>
                    <Nodes content={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        )}
      </table>
    </div>
  )
}

// A page alone on its line: the page chip in its place (name and check state); the plain path if it may not be previewed.
function LineContent({ content, pages }: { content: Inline[]; pages: boolean }) {
  const artifact = pages ? artifactLine(content) : null
  if (artifact !== null) return <ArtifactCardChip id={artifact} />
  const page = pages ? pageLine(content) : null
  if (page === null) return <Nodes content={content} />
  return <HtmlPreviewChip link={{ path: page.path, query: "", hash: "" }} label={page.label} fallback={<Nodes content={content} />} />
}

function BlockView({ block, lead, pages }: { block: Block; lead: ReactNode; pages: boolean }) {
  switch (block.kind) {
    case "paragraph":
      return (
        <div className="rt-line">
          {lead}
          <LineContent content={block.content} pages={pages} />
        </div>
      )
    case "heading":
      return (
        <div className={`rt-line rt-h rt-h${block.level ?? 1}`}>
          {lead}
          <strong>
            <Nodes content={block.content} />
          </strong>
        </div>
      )
    case "bullet":
    case "numbered":
      return (
        <div className="rt-item" style={block.depth ? { marginLeft: `${block.depth * 1.4}em` } : undefined}>
          <span className="rt-marker" aria-hidden="true">
            {block.kind === "numbered" ? `${block.number}.` : block.depth ? "◦" : "•"}
          </span>
          <span>
            <LineContent content={block.content} pages={pages} />
          </span>
        </div>
      )
    case "quote":
      return (
        <div className="rt-quote">
          <Nodes content={block.content} />
        </div>
      )
    case "code":
      return (
        <CodeBlock text={block.text} className="rt-pre">
          <code>{block.text}</code>
        </CodeBlock>
      )
    case "table":
      return <TableView block={block} />
    case "blank":
      return <div className="rt-blank" />
    default:
      block satisfies never
      return null
  }
}

// lead goes in front of the first line, e.g. the @mention on my messages; before a list or code it gets its own line.
// With a message id the parse is reused across polls. paths={false} shows local paths as plain text (the phone).
// pages: a page alone on its line shows as its chip (a reply); the row under the bubble then skips it.
export function FormattedText({ id, text, preview = false, lead = null, paths = true, pages = false }: { id?: string; text: string; preview?: boolean; lead?: ReactNode; paths?: boolean; pages?: boolean }) {
  const parsed = id === undefined ? parseRichText(text, { preview }) : blocksFor(id, text, preview)
  const mentions = useContext(MentionsContext)
  const pathed = paths ? parsed : plainPaths(parsed)
  const mentioned = useMemo(() => (mentions === null ? pathed : addMentions(pathed, mentions.roster)), [pathed, mentions])
  const blocks = useRefLinks(mentioned)
  const first = blocks.at(0)?.kind
  const leadInline = first === "paragraph" || first === "heading"
  return (
    <>
      {!leadInline && lead !== null && <div className="rt-line">{lead}</div>}
      {blocks.map((block, index) => (
        <BlockView key={index} block={block} lead={leadInline && index === 0 ? lead : null} pages={pages && paths} />
      ))}
    </>
  )
}
