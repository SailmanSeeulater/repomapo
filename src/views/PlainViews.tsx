import { lazy, Suspense } from 'react'
import type { Model } from '../data/model'
import type { PlainView } from './links'

const VIEWS = {
  home: lazy(() => import('./map/App')),
  list: lazy(() => import('./list/App')),
  story: lazy(() => import('./story/App')),
  timeline: lazy(() => import('./timeline/App')),
  layers: lazy(() => import('./layers/App')),
}

/** One of the five plain views, inside the class its styles are kept to. */
export function PlainViews({ view, model }: { view: PlainView; model: Model }) {
  const Shown = VIEWS[view]
  return (
    <div className={`v-${view === 'home' ? 'map' : view}`} key={view}>
      <Suspense fallback={null}>
        <Shown model={model} />
      </Suspense>
    </div>
  )
}
