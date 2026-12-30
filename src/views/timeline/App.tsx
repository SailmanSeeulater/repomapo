import { useEffect, useMemo } from 'react'
import type { Model } from '../../data/model'
import { Home } from './Home'
import { Plan } from './Plan'
import { Player } from './Player'
import { HOME, recordingOf, useHash } from './recording'
import { Rest } from './Rest'
import './style.css'

export default function TimelineView({ model }: { model: Model }) {
  const rec = useMemo(() => recordingOf(model), [model])
  const hash = useHash()

  if (!rec) return <Nothing />
  const [slug, second, third] = hash.replace(/^#\/?/, '').split('/')
  if (!slug) return <Home rec={rec} />
  if (slug === 'not-recorded') return <Rest rec={rec} />
  const thing = rec.bySlug.get(slug)
  if (!thing) return <main className="page"><h1>There is nothing at this address.</h1><p className="lede"><a href={HOME}>Go to the recording</a></p></main>
  if (second === 'code' || !thing.runs.length) return <Plan key={slug} rec={rec} thing={thing} step={Number(third) || 1} />
  const no = Math.min(thing.runs.length, Math.max(1, Number(second) || thing.runs.length))
  return <Player key={`${slug}/${no}`} rec={rec} thing={thing} no={no} step={Number(third) || null} />
}

/** The one view that is only about a recording. */
function Nothing() {
  useEffect(() => { document.title = 'The recording' }, [])
  return (
    <main className="page">
      <h1>Nothing is recorded yet.</h1>
      <p className="lede">This view replays real requests, and this repo has no recording. <code>npm run record</code> makes one, on a computer that can run the program. The other views in the menu work without it.</p>
    </main>
  )
}
