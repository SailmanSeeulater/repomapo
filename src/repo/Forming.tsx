import { useEffect, useMemo, useRef, useState } from 'react'
import { areaFinder, namesOf } from '../data/areas'
import { landOf, nameFor, outline } from '../views/map/geometry'
import { hand, Sky } from '../views/map/sky'
import { cap, still } from '../views/map/Stage'
import type { Progress } from './open'
import { Paste } from './Paste'
import '../views/map/style.css'

const n = (x: number) => x.toLocaleString('en')

/**
 * The map while it is being made. The folders are known at once, so they are there from the start;
 * each fills in as its files arrive and grows to the size of what is found in them. The real map
 * then takes over: it knows what calls what, and moves each to where it belongs.
 */
export function Forming({ repo, source, progress, error, needsToken, onRepo }: { repo: string; source: string; progress: Progress | null; error: string | null; needsToken: boolean; onRepo(key: string): void }) {
  const [size, setSize] = useState({ w: innerWidth, h: innerHeight })
  useEffect(() => {
    const read = () => setSize({ w: innerWidth, h: innerHeight })
    addEventListener('resize', read)
    // so that the real map is there the moment it is wanted
    void import('../views/map/App')
    return () => removeEventListener('resize', read)
  }, [])
  const [done, setDone] = useState(0)
  const listing = progress?.listing
  const areas = useMemo(() => {
    if (!listing) return null
    const { of, all: areas } = areaFinder(listing.paths), names = namesOf(areas)
    const all = new Map<string, { path: string; name: string; files: string[] }>()
    for (const p of listing.paths) {
      const path = of(p)
      ;(all.get(path) ?? all.set(path, { path, name: names.get(path)!, files: [] }).get(path)!).files.push(p)
    }
    return [...all.values()]
  }, [listing])
  const last = useRef<Sky | null>(null)
  const sky = useMemo(() => (areas ? (last.current = new Sky(areas.map((a) => ({ path: a.path, size: a.files.length * 5 })), landOf(size.w, size.h), last.current ?? undefined)) : null), [areas, size])

  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!sky || !areas || !progress) return
    const el = root.current!, calm = still()
    const paths = new Map([...el.querySelectorAll<SVGPathElement>('path[data-area]')].map((p) => [p.dataset.area!, p]))
    const names = new Map([...el.querySelectorAll<HTMLElement>('div[data-area]')].map((p) => [p.dataset.area!, p]))
    const shown = new Map<string, number>()
    let id = 0, was = 0, seen = -1
    const tick = (now: number) => {
      id = requestAnimationFrame(tick)
      const dt = Math.min(0.05, was ? (now - was) / 1000 : 0)
      was = now
      const { read } = progress
      const fresh = read.size !== seen
      if (fresh) {
        setDone((seen = read.size))
        const average = Math.max(1, [...read.values()].reduce((a, b) => a + b, 0) / Math.max(1, read.size))
        // what is still to come is taken to be like what has come
        if (!calm || read.size === listing!.paths.length) sky.aim(new Map(areas.map((a) => [a.path, a.files.reduce((s, f) => s + (read.get(f) ?? average), 0)])), calm)
      }
      if (!calm) sky.step(dt)
      for (const a of areas) {
        const want = a.files.reduce((s, f) => s + Number(read.has(f)), 0) / a.files.length
        const v = shown.get(a.path) ?? 0, next = calm ? want : v + (want - v) * Math.min(1, dt * 7)
        shown.set(a.path, next)
        const r = sky.regions().get(a.path)!, p = paths.get(a.path)!, b = names.get(a.path)!
        p.setAttribute('d', outline(r.ring))
        p.style.opacity = String(0.4 + 0.6 * next)
        b.style.opacity = String(0.45 + 0.55 * next)
        b.style.transform = `translate(${r.mid.x.toFixed(2)}px, ${r.mid.y.toFixed(2)}px) translate(-50%, -50%)`
      }
    }
    id = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(id)
      hand(source, sky)
    }
  }, [sky, areas, progress, listing, source])

  const total = listing?.paths.length ?? 0
  return (
    <div className="v-map">
      <main>
        <h1 className="sr">Mapping {repo}</h1>
        {error ? (
          <div className="failed">
            <p role="alert">{error}</p>
            <Paste key={repo} first={`github.com/${repo}`} needsToken={needsToken} onRepo={onRepo} />
          </div>
        ) : (
          <>
            <div className="search forming" style={{ '--middle': `${size.w / 2}px`, '--pill': `${Math.min(520, size.w - 28)}px` } as React.CSSProperties}>
              <div className="pill">
                <span>{repo}</span>
              </div>
            </div>
            <div className="invite">
              <p role="status">{!listing ? 'Asking GitHub for the files' : done < total ? <>Reading {n(done)} of {n(total)} files</> : 'Working out what calls what'}</p>
            </div>
            <div className="stage3" ref={root} key={listing?.commit}>
              <svg width={size.w} height={size.h} aria-hidden="true">
                {areas?.map((a) => <path key={a.path} data-area={a.path} className="region" />)}
              </svg>
              {areas?.map((a) => {
                const ground = sky!.regions().get(a.path)!, { font, wide } = nameFor(ground)
                return (
                  <div key={a.path} data-area={a.path} className="name" style={{ '--size': `${font.toFixed(1)}px`, maxWidth: wide } as React.CSSProperties}>
                    <b>{cap(a.name)}</b>
                    {ground.box.w > 84 && <span>{a.files.length === 1 ? '1 file' : `${n(a.files.length)} files`}</span>}
                  </div>
                )
              })}
            </div>
          </>
        )}
      </main>
    </div>
  )
}
