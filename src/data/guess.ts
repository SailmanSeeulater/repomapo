// Which side each folder is probably on, for whoever asks to see the frontend and the backend of any
// repo. Unlike the colours, which only say what is clear, this gives its best guess and the reason
// for it. What nothing points to stays in between.
import { SETS_UP, type Ground, type Job } from './jobs'
import type { Side } from './sides'
import type { Sym } from '../types'

export interface Guess { side: Side | 'data' | null; why: string; /** Not from the code itself, but from its name or from who calls it. */ loose?: boolean }

/** Folder names that are used for one side nearly everywhere; the last one in a path that says something counts. */
const FRONT = /^(front-?end|client|web|webapp|www|browser|dom|ui|components?|pages|screens?|widgets?|layouts?|hooks|styles|theme|icons|portico)$/
const BACK = /^(back-?end|server|api|controllers?|routes?|routers?|endpoints?|resolvers?|middlewares?|repositor(y|ies)|migrations?|db|database|workers?|webhooks?)$/
const nameSays = (path: string): Side | null => {
  for (const part of path.toLowerCase().split('/').reverse()) {
    if (FRONT.test(part)) return 'front'
    if (BACK.test(part)) return 'back'
  }
  return null
}

/** `side`: of each file, by its number, and `own`: what the file says itself. */
export function guessSides(areas: Ground[], side: (Side | null)[], own: (Side | null)[], job: (s: Sym) => Job | null): Guess[] {
  const out = areas.map((a): Guess => {
    const all = a.syms.length, share = (f: (s: Sym) => boolean) => a.syms.filter(f).length / all
    const is = { screens: share((s) => job(s) === 'screens'), requests: share((s) => job(s) === 'requests'), data: share((s) => job(s) === 'data') }
    // what a folder is used by counts for it, once there is something in the folder itself that says so too
    const on = (x: Side) => (share((s) => own[s.def.file] === x) >= 0.05 ? share((s) => side[s.def.file] === x) : 0)
    const front = on('front'), back = on('back')
    if (is.data >= 0.5) return { side: 'data', why: 'Works with the database' }
    if (front >= 0.25 && back >= 0.25 && Math.max(front, back) < 0.7) return { side: null, why: 'Has some of both' }
    if (front >= 0.3 && front > back) return { side: 'front', why: is.screens >= 0.3 ? 'Draws what people see' : 'Goes with the pages' }
    if (back >= 0.3 || is.requests >= 0.3) return { side: 'back', why: is.requests >= 0.2 && !SETS_UP.test(a.path.toLowerCase().split('/').pop()!) ? 'Takes in requests' : is.data >= 0.2 ? 'Works with the database' : 'Goes with the server' }
    return { side: null, why: '' }
  })
  // where the code itself says nothing: what it is called, then who calls it
  areas.forEach((a, i) => {
    const name = out[i].why ? null : nameSays(a.path)
    if (name) out[i] = { side: name, why: name === 'front' ? 'Named like a frontend' : 'Named like a backend', loose: true }
  })
  for (let round = 0; round < 4; round++) {
    const next = areas.map((a, i): Guess => {
      if (out[i].why) return out[i]
      const n = { front: 0, back: 0 }
      areas.forEach((b, j) => {
        const from = out[j].side
        if (j !== i && from) n[from === 'front' ? 'front' : 'back'] += b.to.get(a.path) ?? 0
      })
      const all = n.front + n.back
      if (all < 3) return out[i]
      if (n.front >= all * 0.8) return { side: 'front', why: 'Mostly called by the frontend', loose: true }
      if (n.back >= all * 0.8) return { side: 'back', why: 'Mostly called by the backend', loose: true }
      return { side: null, why: 'Called by both' }
    })
    if (next.every((g, i) => g === out[i])) break
    next.forEach((g, i) => (out[i] = g))
  }
  return out.map((g) => (g.why ? g : { side: null, why: 'Nothing points either way' }))
}
