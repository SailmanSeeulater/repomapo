import { lazy, Suspense, type ComponentType } from 'react'
import type { Model } from '../data/model'
import type { PlainView } from './links'

const VIEWS = {
  home: lazy(() => import('./map/App')),
  list: lazy(() => import('./list/App')),
  story: lazy(() => import('./story/App')),
  timeline: lazy(() => import('./timeline/App')),
  layers: lazy(() => import('./layers/App')),
}

export interface ViewProps {
  model: Model
  /** A link to another repo was pasted, or asked for. */
  onRepo(key: string): void
  onAsk(): void
}

/** One of the five plain views, inside the class its styles are kept to. */
export function PlainViews({ view, ...props }: { view: PlainView } & ViewProps) {
  const Shown = VIEWS[view] as ComponentType<ViewProps>
  return (
    <div className={`v-${view === 'home' ? 'map' : view}`} key={view}>
      <Suspense fallback={null}>
        <Shown {...props} />
      </Suspense>
    </div>
  )
}
