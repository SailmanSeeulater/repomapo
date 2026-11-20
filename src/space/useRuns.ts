import { useEffect, useMemo, useRef, useState } from 'react'
import { parseOtlp, runsOf, type Run, type Span } from '../data/runtime'

export const RECORDING = 'data/runtime.json'
const POLL = 1500
const MAX_SPANS = 60000

export interface Runs {
  runs: Run[]
  /** Where they came from: a recorded file, Jaeger as it happens, or nowhere. */
  source: 'none' | 'recording' | 'live'
  /** A Jaeger answers through the dev server, so live runs can be turned on. */
  canLive: boolean
  live: boolean
  setLive(on: boolean): void
}

/**
 * The runs the board can show: the recording next to the index (runtime/record.mjs writes it),
 * and, on the dev server with Jaeger running, runs as they happen. `onArrive` hears of each run
 * that turns up while live.
 */
export function useRuns(onArrive: (run: Run) => void): Runs {
  const [spans, setSpans] = useState<Map<string, Span>>(() => new Map())
  const [source, setSource] = useState<Runs['source']>('none')
  const [canLive, setCanLive] = useState(false)
  const [live, setLive] = useState(false)
  const services = useRef<string[]>([])
  const arrive = useRef(onArrive)
  arrive.current = onArrive

  // a recording, when there is one
  useEffect(() => {
    let stale = false
    fetch(RECORDING, { cache: 'no-store' })
      .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.text() : null))
      .then((text) => {
        if (stale || !text) return
        const list = parseOtlp(text)
        if (!list.length) return
        setSpans(new Map(list.map((s) => [s.trace + s.id, s])))
        setSource('recording')
      })
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [])

  // whether a Jaeger is there to read live
  useEffect(() => {
    if (!import.meta.env.DEV) return
    fetch('/jaeger/api/v3/services')
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { services?: string[] } | null) => {
        services.current = (body?.services ?? []).filter((s) => s !== 'jaeger')
        setCanLive(services.current.length > 0)
      })
      .catch(() => {})
  }, [])

  // live: read the last minutes, then keep reading what is new, a little overlapped, since a
  // trace can still be gaining spans (work handed to another thread ends after the request)
  useEffect(() => {
    if (!live) return
    let stale = false
    let since = Date.now() - 5 * 60e3
    const known = new Set<string>()
    let first = true
    const read = async () => {
      const until = Date.now()
      const got: Span[] = []
      for (const service of services.current) {
        const q = new URLSearchParams({
          'query.service_name': service,
          'query.start_time_min': new Date(since - 15e3).toISOString(),
          'query.start_time_max': new Date(until + 60e3).toISOString(),
          'query.num_traces': '500',
        })
        try {
          const r = await fetch(`/jaeger/api/v3/traces?${q}`)
          // Jaeger 2 answers 404 when nothing started in the window: a quiet moment, not a fault
          if (r.ok) got.push(...parseOtlp(await r.text()))
        } catch {
          /* Jaeger went away: try again next time */
        }
      }
      if (stale) return
      since = until
      if (!got.length) return
      setSource('live')
      setSpans((old) => {
        const next = new Map(first ? [] : old)
        for (const s of got) next.set(s.trace + s.id, s)
        // keep the newest when it grows too big
        if (next.size > MAX_SPANS) return new Map([...next].sort((a, b) => b[1].start - a[1].start).slice(0, MAX_SPANS))
        return next
      })
      for (const run of runsOf(got))
        if (!known.has(run.id)) {
          known.add(run.id)
          if (!first) arrive.current(run)
        }
      first = false
    }
    read()
    const timer = setInterval(read, POLL)
    return () => {
      stale = true
      clearInterval(timer)
    }
  }, [live])

  const runs = useMemo(() => runsOf([...spans.values()]), [spans])
  return { runs, source, canLive, live, setLive }
}
