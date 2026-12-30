import { SIDES, type Side } from '../data/sides'
import type { Folder } from '../data/model'

export type Pick = Side | 'other'
/** The class that gives something the colour of its side. */
export const sideClass = (side: Side | null | undefined) => (side ? ` on-${side}` : '')
/** Whether it steps back while the reader looks at one side. */
export const isAway = (side: Side | null, picked: Pick | null) => !!picked && (side ?? 'other') !== picked

/** What the colours mean; pressing one brings that side out. */
export function SideKey({ folders, picked, onPick }: { folders: Folder[]; picked: Pick | null; onPick(p: Pick | null): void }) {
  const has = (['front', 'back', 'other'] as const).filter((p) => folders.some((f) => (f.side ?? 'other') === p))
  return (
    <div className="side-key" role="group" aria-label="Show one side of the app">
      {has.map((p) => (
        <button key={p} type="button" className={p === 'other' ? '' : `on-${p}`} aria-pressed={picked === p} title={p === 'other' ? 'Used by both sides, or by neither' : undefined} onClick={() => onPick(picked === p ? null : p)}>
          {p === 'other' ? 'Other' : SIDES[p]}
        </button>
      ))}
    </div>
  )
}
