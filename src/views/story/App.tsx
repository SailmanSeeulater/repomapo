import { useEffect, useState } from 'react'
import type { Model } from '../../data/model'
import { Contents } from './Contents'
import { Article } from './Article'
import { readPlace } from './story'
import './style.css'

export default function StoryView({ model: m }: { model: Model }) {
  const [place, setPlace] = useState(readPlace)
  useEffect(() => {
    const moved = () => setPlace(readPlace())
    // the article puts the reader back at a step itself
    const was = history.scrollRestoration
    history.scrollRestoration = 'manual'
    addEventListener('hashchange', moved)
    addEventListener('popstate', moved)
    return () => {
      history.scrollRestoration = was
      removeEventListener('hashchange', moved)
      removeEventListener('popstate', moved)
    }
  }, [])

  if (!place) return <Contents model={m} />
  const thing = m.things.find((t) => t.name === place.name)
  if (!thing)
    return (
      <main className="page notice">
        <h1>Nothing here by that name</h1>
        <p>This link points at something that is no longer in the code.</p>
        <p><a className="go" href="#">Back to the contents</a></p>
      </main>
    )
  return <Article key={thing.id} model={m} thing={thing} place={place} />
}
