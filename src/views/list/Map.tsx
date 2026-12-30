import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { layout } from './layout'
import type { Step } from './steps'
import { plain } from './words'

/** Only the functions of this one request, in their folders, joined by the calls between them. */
export function PathMap({ steps, visible, number, entry, at, folded, onStep }: { steps: Step[]; visible: number[]; number: Map<number, number>; entry: string; at: number; folded(i: number): number; onStep(i: number): void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<[number, number] | null>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    const read = () => setSize((was) => (was && was[0] === el.clientWidth && was[1] === el.clientHeight ? was : [el.clientWidth, el.clientHeight]))
    read()
    const seen = new ResizeObserver(read)
    seen.observe(el)
    return () => seen.disconnect()
  }, [])
  const plan = useMemo(() => size && layout(steps, visible, entry, size[0], size[1]), [steps, visible, entry, size])

  const here = plan?.places.get(at)
  useEffect(() => {
    const el = ref.current
    if (!el || !here || el.scrollHeight <= el.clientHeight) return
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (here.y < el.scrollTop + 30 || here.y + here.h > el.scrollTop + el.clientHeight - 30) el.scrollTo({ top: here.y - el.clientHeight / 2, behavior: calm ? 'auto' : 'smooth' })
  }, [here])

  const arriving = plan?.wires.find((w) => w.to === at)
  const reached = (i: number) => at < 0 || i <= at
  // drawn last, so the line into the current step is never under another one
  const wires = plan ? [...plan.wires].sort((a, b) => Number(a.to === at) - Number(b.to === at)) : []
  return (
    <div className="map" ref={ref}>
      {plan && (
        <div className="map-in" style={{ height: plan.height }}>
          {plan.boxes.map((b) => (
            <div key={b.name} className="box" style={{ transform: `translate(${b.x}px, ${b.y}px)`, width: b.w, height: b.h }} />
          ))}
          <svg className="lanes" aria-hidden="true">
            <defs>
              {['ahead', 'done', 'here'].map((k) => (
                <marker key={k} id={'tip-' + k} className={'tip ' + k} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto">
                  <path d="M0 .8 7 4 0 7.2Z" />
                </marker>
              ))}
            </defs>
            {wires.map((w) => {
              const k = w.to === at ? 'here' : reached(w.to) ? 'done' : 'ahead'
              return <path key={w.to} className={`wire ${k}${steps[w.to].unplanned ? ' loose' : ''}`} d={w.d} markerEnd={`url(#tip-${k})`} />
            })}
          </svg>
          {plan.boxes.map((b) => (
            <span key={b.name} className="box-name" style={{ transform: `translate(${b.nameX}px, ${b.y + (plan.tight ? 6 : 9)}px)` }}>{b.name}</span>
          ))}
          {[...plan.places.values()].sort((a, b) => a.i - b.i).map((p) => {
            const s = steps[p.i]
            const inside = folded(p.i)
            return (
              <button
                key={s.id}
                className={`stop${p.i === at ? ' here' : reached(p.i) ? '' : ' ahead'}`}
                style={{ transform: `translate(${p.x}px, ${p.y}px)`, width: p.w, height: p.h }}
                title={`${plain(s)}\n${s.name}`}
                aria-current={p.i === at ? 'step' : undefined}
                onClick={() => onStep(p.i)}
              >
                <span className="num">{number.get(p.i)}</span>
                <span className="stop-words">
                  <b>{plain(s)}</b>
                  {!plan.tight && <span className="mono">{s.name}</span>}
                </span>
                {inside > 0 && <span className="stop-more">+{inside}</span>}
              </button>
            )
          })}
          {arriving && <i key={at} className="walker" style={{ offsetPath: `path("${arriving.d}")` }} />}
        </div>
      )}
    </div>
  )
}
