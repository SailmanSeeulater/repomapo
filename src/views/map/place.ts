import { useSyncExternalStore } from 'react'

/**
 * Where the page is, kept in the address after the #:
 *   #thing=TogetherController.post&run=1a2b3c4d&step=4&code   a thing, one of its runs, a step, its code open
 *   #thing=...&in=CalendarFeedService.sync                    only what that function calls
 *   #folder=service      #function=MessageService.post:42     a folder, a function
 *   #halves                                                   any of them, on the map split in two
 * An empty hash is the map at rest.
 */
export interface Place {
  thing?: string
  run?: string
  in?: string
  /** From 1. */
  step?: number
  code?: boolean
  folder?: string
  function?: string
  /** The map split into a frontend and a backend. Stays while going from one place to another. */
  halves?: boolean
}

const listeners = new Set<() => void>()
const tell = () => listeners.forEach((f) => f())
addEventListener('hashchange', tell)
addEventListener('popstate', tell)

export const usePlace = (): Place => {
  const hash = useSyncExternalStore((f) => (listeners.add(f), () => listeners.delete(f)), () => location.hash)
  return read(hash)
}

function read(hash: string): Place {
  const q = new URLSearchParams(hash.replace(/^#/, ''))
  const step = Number(q.get('step'))
  return {
    thing: q.get('thing') ?? undefined,
    run: q.get('run') ?? undefined,
    in: q.get('in') ?? undefined,
    step: Number.isInteger(step) && step > 0 ? step : undefined,
    code: q.has('code'),
    folder: q.get('folder') ?? undefined,
    function: q.get('function') ?? undefined,
    halves: q.has('halves') || undefined,
  }
}

function write(p: Place): string {
  const out = (['thing', 'run', 'in', 'step', 'folder', 'function'] as const).filter((k) => p[k] != null).map((k) => `${k}=${encodeURIComponent(String(p[k])).replace(/%3A/g, ':').replace(/%2F/g, '/')}`)
  if (p.code) out.push('code')
  if (p.halves) out.push('halves')
  return out.length ? '#' + out.join('&') : ''
}

/** Goes somewhere. `quiet` replaces the address, so Back does not have to undo every step. */
export function go(to: Place, quiet = false) {
  const p = { halves: read(location.hash).halves, ...to }
  const url = location.pathname + location.search + write(p)
  if (write(p) === location.hash) return
  if (quiet) history.replaceState(null, '', url)
  else history.pushState(null, '', url)
  tell()
}
