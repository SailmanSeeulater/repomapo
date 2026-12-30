import { useMemo } from 'react'
import type { Model } from '../../data/model'
import { List } from './List'
import './style.css'
import { HOME, slugs, useRoute, write } from './route'
import { Story } from './Story'
import { seenInside } from './words'

export default function ListView({ model }: { model: Model }) {
  const route = useRoute()
  const bySlug = useMemo(() => slugs(model), [model])
  const slugOf = useMemo(() => new Map([...bySlug].map(([slug, t]) => [t.id, slug])), [bySlug])
  const inside = useMemo(() => seenInside(model), [model])
  if (!route.thing) return <List model={model} slugOf={slugOf} inside={inside} />
  const thing = bySlug.get(route.thing)
  if (!thing)
    return (
      <main className="wait">
        <h1>Nothing here has that name</h1>
        <p>The link asks for <code>{route.thing}</code>, which is not in this code.</p>
        <a className="btn" href={write(HOME)}>See everything it does</a>
      </main>
    )
  return <Story key={thing.id} model={model} thing={thing} route={route} slugOf={slugOf} inside={inside} />
}
