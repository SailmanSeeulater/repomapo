// Where you are, kept in the address: back, forward and links all work.
// #open=service/GoalService.java&code=GoalService.getGoals   looking inside a box
// #see=TogetherController.post&run=2&step=4&code=1           following one request
import { useEffect, useState } from 'react'

export interface Place {
  /** A box, then what is open inside it. */
  open: string[]
  see: string | null
  run: number
  step: number
  /** '1' follows the step; anything else is a function's name. */
  code: string | null
}
export const HOME: Place = { open: [], see: null, run: 1, step: 1, code: null }

const enc = (s: string) => encodeURIComponent(s).replace(/%20/g, '+')
export function write(p: Place): string {
  const q: string[] = []
  if (p.see) {
    q.push(`see=${enc(p.see)}`)
    if (p.run > 1) q.push(`run=${p.run}`)
    q.push(`step=${p.step}`)
  } else if (p.open.length) q.push(`open=${p.open.map(enc).join('/')}`)
  if (p.code) q.push(`code=${enc(p.code)}`)
  return '#' + q.join('&')
}
export function read(hash: string): Place {
  const q = new Map(hash.replace(/^#/, '').split('&').filter(Boolean).map((kv) => [kv.split('=')[0], kv.slice(kv.indexOf('=') + 1)] as const))
  const dec = (s: string) => {
    try {
      return decodeURIComponent(s.replace(/\+/g, ' '))
    } catch {
      return s
    }
  }
  const num = (k: string) => Math.max(1, Math.floor(Number(q.get(k))) || 1)
  return { open: (q.get('open') ?? '').split('/').filter(Boolean).map(dec), see: q.has('see') ? dec(q.get('see')!) : null, run: num('run'), step: num('step'), code: q.get('code') ? dec(q.get('code')!) : null }
}

export function usePlace(): [Place, (p: Place, replace?: boolean) => void] {
  const [place, set] = useState(() => read(location.hash))
  useEffect(() => {
    const on = () => set(read(location.hash))
    addEventListener('popstate', on)
    addEventListener('hashchange', on)
    return () => {
      removeEventListener('popstate', on)
      removeEventListener('hashchange', on)
    }
  }, [])
  const go = (p: Place, replace = false) => {
    const url = location.pathname + location.search + (write(p) === '#' ? '' : write(p))
    if (replace) history.replaceState(null, '', url)
    else history.pushState(null, '', url)
    set(p)
  }
  return [place, go]
}
