import type { MindMap, MindMapNode } from '../../lib/asciiTree'
import type { ReactNode } from 'react'
import { blockDir, isLatinOnly, tokenizeBidi } from '../../lib/bidiText'
import { toPersianDigits } from '../../lib/shamsi'

// Draws a chapter-note mind map as nested cards. Box-drawing trees
// (lib/asciiTree) get: the topic on top, each main branch as a
// numbered card in reading order, its sub-branches inside it. "→" outlines
// (lib/arrowOutline) get numbered steps in order, joined by a line. Works the same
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

/** One sub-item of a flow step: "label: text", with its own sub-items. */
function FlowSub({ node }: { node: MindMapNode }) {
  return (
    <li>
      <div className="mmf-sub">
        <Txt as="b" text={node.title.replace(/^•\s*/, '')} />
        {node.body.map((l, i) => (
          <Txt key={i} text={l} />
        ))}
      </div>
      {node.children.length > 0 && (
        <ul className="mmf-subs">
          {node.children.map((c, i) => (
            <FlowSub key={i} node={c} />
          ))}
        </ul>
      )}
    </li>
  )
}

function FlowSteps({ steps, start = 0 }: { steps: MindMapNode[]; start?: number }) {
  return (
    <ol className="mmf-steps">
      {steps.map((st, i) => (
        <li key={i} className="mmf-step" style={{ ['--mm-c' as string]: BRANCH_COLORS[(start + i) % BRANCH_COLORS.length] }}>
          <span className="mm-num">{toPersianDigits(String(i + 1))}</span>
          <div className="mmf-card">
            <Txt as="b" text={st.title} />
            {st.body.map((l, j) => (
              <Txt key={j} text={l} />
            ))}
            {st.children.length > 0 && (
              <ul className="mmf-subs">
                {st.children.map((c, j) => (
                  <FlowSub key={j} node={c} />
                ))}
              </ul>
            )}
          </div>
        </li>
      ))}
    </ol>
  )
}

/** A "→" outline: the topic, then numbered steps in order joined by a line. */
function FlowView({ map }: { map: MindMap }) {
  return (
    <div className="mm mmf" dir="rtl" role="figure" aria-label={`نقشهٔ ذهنی${map.root.title ? `: ${map.root.title}` : ''}`}>
      {map.root.title && (
        <div className="mm-root">
          <Txt as="b" text={map.root.title} />
        </div>
      )}
      <FlowSteps steps={map.root.children} />
      {map.stages.map((st, i) => (
        <div key={i} className="mm-stage">
          {st.title && (
            <div className="mm-root sub">
              <Txt as="b" text={st.title} />
            </div>
          )}
          <FlowSteps steps={st.children} start={i + 2} />
        </div>
      ))}
    </div>
  )
}

export function MindMapView({ map }: { map: MindMap }) {
  if (map.kind === 'flow') return <FlowView map={map} />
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
