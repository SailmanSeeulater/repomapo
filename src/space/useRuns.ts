import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isJob, parseOtlp, runsOf, type Run, type Span } from '../data/runtime'

export const RECORDING = 'data/runtime.json'
const POLL = 1500
const MAX_SPANS = 60000
const JAEGER = 'localhost:16686'

export interface Runs {
  runs: Run[]
  /** Where they came from: a recorded file, Jaeger as it happens, or nowhere. */
  source: 'none' | 'recording' | 'live'
  /** A Jaeger answers through the dev server, so live runs can be turned on. */
  canLive: boolean
  live: boolean
  setLive(on: boolean): void
  /** Why the last live read failed, in a sentence a person reads, or null when it worked. */
  trouble: string | null
}

/**
 * A run is whole once its root is a real root: a span with no parent at all, a request the
 * program answered, or a job it started. Until then the top of the trace is a child whose parent
 * has not been exported yet, and announcing it would show half a run.
 */
const whole = (run: Run) => run.root.parent == null || run.root.kind === 'server' || isJob(run.root)

/**
 * The runs the board can show: the recording next to the index (runtime/record.mjs writes it),
 * and, on the dev server with Jaeger running, runs as they happen. `onArrive` hears of each run
 * that turns up while live.
 */
export function useRuns(onArrive: (run: Run) => void): Runs {
  // The recording and the live spans are kept apart, so going live and back never loses the
  // recording: live only decides which of the two the board is shown.
  const [recording, setRecording] = useState<Span[]>([])
  const [liveSpans, setLiveSpans] = useState<Span[]>([])
  const [canLive, setCanLive] = useState(false)
  const [live, setLiveState] = useState(false)
  const [trouble, setTrouble] = useState<string | null>(null)
  const services = useRef<string[]>([])
  const arrive = useRef(onArrive)
  arrive.current = onArrive

  const setLive = useCallback((on: boolean) => {
    setLiveState(on)
    // Each time live starts it starts empty, so runs from an earlier live session do not linger,
    // and turning it off leaves no stale complaint about Jaeger behind.
    if (on) setLiveSpans([])
    else setTrouble(null)
  }, [])

  // a recording, when there is one
  useEffect(() => {
    let stale = false
    fetch(RECORDING, { cache: 'no-store' })
      // the dev server answers a missing file with the app's HTML, so only JSON counts
      .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? r.text() : null))
      .then((text) => {
        if (stale || !text) return
        const list = parseOtlp(text)
        if (list.length) setRecording(list)
      })
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [])

  // whether a Jaeger is there to read live
  useEffect(() => {
    if (!import.meta.env.DEV) return
    let stale = false
    fetch('/jaeger/api/v3/services')
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { services?: string[] } | null) => {
        if (stale) return
        services.current = (body?.services ?? []).filter((s) => s !== 'jaeger')
        setCanLive(services.current.length > 0)
      })
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [])

  // Live: read the last few minutes, then keep reading what is new. Each read waits for the one
  // before it to finish, so a slow Jaeger never has reads piling up on top of each other. Every
  // value lives inside this one effect run, so under StrictMode's mount, unmount, mount the first
  // loop is cancelled before the second starts and the two never share state.
  useEffect(() => {
    if (!live) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const abort = new AbortController()
    // spans by trace, then by span id, so reading the same span twice changes nothing
    const traces = new Map<string, Map<string, Span>>()
    let count = 0
    const known = new Set<string>()
    // Traces that gained spans and have not been looked at for announcing yet. It lives outside a
    // single read so a read that fails part way still gets its arrivals announced by the next one.
    const pending = new Set<string>()
    // Where each service's next read starts. Each service moves on by itself, so one that keeps
    // failing neither holds the others back nor makes their windows grow.
    const since = new Map<string, number>()
    const start = Date.now() - 5 * 60e3

    const fetchService = async (service: string, until: number) => {
      // A service that has been failing reads from at most five minutes back, so a long outage
      // cannot widen the window without limit and push the newest traces past the 500 cap.
      const from = Math.max(since.get(service) ?? start, until - 5 * 60e3)
      const q = new URLSearchParams({
        'query.service_name': service,
        // Work handed to another thread can end long after the request that started it, so a
        // trace keeps gaining spans for a while. Looking back two minutes on every read picks
        // those up without tracking which traces are still open. It costs re-reading the same
        // traces each poll, but Jaeger's v3 API returns whole traces and spans are merged by
        // trace and span id, so a re-read only repeats what is already there.
        'query.start_time_min': new Date(from - 120e3).toISOString(),
        'query.start_time_max': new Date(until + 60e3).toISOString(),
        'query.num_traces': '500',
      })
      const r = await fetch(`/jaeger/api/v3/traces?${q}`, { signal: abort.signal })
      // Jaeger 2 answers 404 when nothing started in the window: a quiet moment, not a fault
      if (r.status === 404) return []
      if (!r.ok) throw new Error(`Jaeger answered ${r.status}`)
      return parseOtlp(await r.text())
    }

    // Drops whole traces, the oldest first, down to well under the limit, so a long live session
    // stays bounded and the trim does not have to run again on the very next read.
    const trim = () => {
      if (count <= MAX_SPANS) return
      const oldest = [...traces].map(([id, spans]) => [id, [...spans.values()].reduce((m, s) => Math.min(m, s.start), Infinity), spans.size] as const)
      oldest.sort((a, b) => a[1] - b[1])
      for (const [id, , size] of oldest) {
        if (count <= MAX_SPANS * 0.8) break
        traces.delete(id)
        count -= size
      }
    }

    const read = async () => {
      const until = Date.now()
      const asked = services.current
      const results = await Promise.allSettled(asked.map((s) => fetchService(s, until)))
      if (stopped) return

      // Traces seen in a service's first answer were already there when live was turned on.
      const quiet = new Set<string>()
      let changed = false
      results.forEach((result, i) => {
        if (result.status !== 'fulfilled') return
        const first = !since.has(asked[i])
        since.set(asked[i], until)
        for (const s of result.value) {
          if (first) quiet.add(s.trace)
          const spans = traces.get(s.trace) ?? traces.set(s.trace, new Map()).get(s.trace)!
          if (spans.has(s.id)) continue
          spans.set(s.id, s)
          count++
          changed = true
          if (!first) pending.add(s.trace)
        }
      })
      if (changed) {
        trim()
        setLiveSpans([...traces.values()].flatMap((spans) => [...spans.values()]))
      }
      // A failed service keeps its old start, so its next read covers this window again.
      setTrouble(results.some((r) => r.status === 'rejected') ? `Jaeger is not answering at ${JAEGER}.` : null)

      // Runs already there when live was turned on are not news: note them, quietly. A run that
      // is not whole yet stays unknown, so it is announced once the rest of it arrives.
      const there = [...quiet].filter((id) => traces.has(id))
      if (there.length)
        for (const run of runsOf(there.flatMap((id) => [...traces.get(id)!.values()]))) {
          pending.delete(run.id)
          if (whole(run)) known.add(run.id)
        }

      const fresh = [...pending].filter((id) => !known.has(id) && traces.has(id))
      pending.clear()
      if (!fresh.length) return
      const runs = runsOf(fresh.flatMap((id) => [...traces.get(id)!.values()]))
      // runsOf gives the latest first; announce in the order they happened
      for (const run of runs.reverse())
        if (whole(run)) {
          known.add(run.id)
          arrive.current(run)
        }
    }

    const loop = async () => {
      try {
        await read()
      } catch {
        /* parsing failed on a strange answer: try again next time */
      }
      if (!stopped) timer = setTimeout(loop, POLL)
    }
    loop()
    return () => {
      stopped = true
      clearTimeout(timer)
      abort.abort()
    }
  }, [live])

  const shown = live ? liveSpans : recording
  const runs = useMemo(() => runsOf(shown), [shown])
  const source: Runs['source'] = live ? 'live' : recording.length ? 'recording' : 'none'
  return { runs, source, canLive, live, setLive, trouble }
}
