import type { MindMap, MindMapNode } from '../../lib/asciiTree'
import type { ReactNode } from 'react'
import { blockDir, isLatinOnly, tokenizeBidi } from '../../lib/bidiText'
import { toPersianDigits } from '../../lib/shamsi'

// Draws a chapter-note mind map (parsed from its box-drawing source by
// lib/asciiTree) as nested cards: the topic on top, each main branch as a
// numbered card in reading order, its sub-branches inside it. Works the same
// on a phone (one column) and an iPad (a grid), with no sideways scrolling.

/**
 * Mixed Persian/English line: laid out RTL when it has any Persian, with each
 * English run isolated so "آسیب اندوتلیال (TMA spectrum)" keeps its brackets
 * and word order (same rules as the chapter text, lib/bidiText).
 */
function Txt({ text, as: Tag = 'p' }: { text: string; as?: 'p' | 'b' }) {
  let content: ReactNode
  if (isLatinOnly(text)) content = <bdi dir="ltr">{text}</bdi>
  else
    content = tokenizeBidi(text).map((t, i) =>
      t.isolate ? (
        <bdi key={i} dir="ltr">
          {t.text}
        </bdi>
      ) : (
        t.text
      )
    )
  return <Tag dir={blockDir(text)}>{content}</Tag>
}

const BRANCH_COLORS = ['#1F6FEB', '#0E8A6A', '#B5531F', '#7A3FC4', '#B8327A', '#2B7A99', '#8A6D10']

function Lines({ lines }: { lines: string[] }) {
  if (!lines.length) return null
  return (
    <div className="mm-body">
      {lines.map((l, i) =>
        l === '↓' ? (
          <span key={i} className="mm-step" aria-hidden="true">
            ↓
          </span>
        ) : (
          <Txt key={i} text={l} />
        )
      )}
    </div>
  )
}

function Branch({ node, color, index, depth }: { node: MindMapNode; color: string; index: number; depth: number }) {
  return (
    <div className={`mm-node d${Math.min(depth, 3)}`} style={{ ['--mm-c' as string]: color }}>
      <div className="mm-head">
        {depth === 1 && <span className="mm-num">{toPersianDigits(String(index + 1))}</span>}
        <Txt as="b" text={node.title} />
      </div>
      <Lines lines={node.body} />
      {node.children.length > 0 && (
        <div className="mm-kids">
          {node.children.map((c, i) => (
            <Branch key={i} node={c} color={color} index={i} depth={depth + 1} />
          ))}
        </div>
      )}
    </div>
  )
}

function Row({ nodes }: { nodes: MindMapNode[] }) {
  return (
    <div className={`mm-row n${Math.min(nodes.length, 5)}`}>
      {nodes.map((c, i) => (
        <Branch key={i} node={c} color={BRANCH_COLORS[i % BRANCH_COLORS.length]} index={i} depth={1} />
      ))}
    </div>
  )
}

export function MindMapView({ map }: { map: MindMap }) {
  return (
    <div className="mm" dir="rtl" role="figure" aria-label={`نقشهٔ ذهنی: ${map.root.title}`}>
      <div className="mm-root">
        <Txt as="b" text={map.root.title} />
        {map.root.body
          .filter((l) => l !== '↓')
          .map((l, i) => (
            <Txt key={i} text={l} />
          ))}
      </div>
      <Row nodes={map.root.children} />
      {map.stages.map((st, i) => (
        <div key={i} className="mm-stage">
          {st.title && (
            <div className="mm-root sub">
              <Txt as="b" text={st.title} />
            </div>
          )}
          <Row nodes={st.children} />
        </div>
      ))}
      {map.notes.length > 0 && (
        <div className="mm-notes">
          {map.notes.map((l, i) => (
            <Txt key={i} text={l} />
          ))}
        </div>
      )}
    </div>
  )
}
