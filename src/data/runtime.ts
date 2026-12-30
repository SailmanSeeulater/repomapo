/**
 * Real runs of the program: OpenTelemetry traces, read as OTLP JSON, and matched back to the
 * functions in the index. A trace is one request (or one run of a timer); each span in it is a
 * step the program took. Spans the agent puts on functions carry their class and method, which is
 * how they are found on the board. SQL, Redis and outgoing calls have no function of their own:
 * they belong to the function they ran under.
 *
 * Only types are imported, so scripts can run this file under Node directly.
 */
import type { Index } from '../types'

export type Value = string | number | boolean

export interface Span {
  trace: string
  id: string
  parent: string | null
  name: string
  kind: 'server' | 'client' | 'internal' | 'producer' | 'consumer' | 'unspecified'
  /** The instrumentation that made it ("io.opentelemetry.jdbc"). */
  scope: string
  /** Microseconds since the epoch. */
  start: number
  /** Microseconds. */
  dur: number
  error: boolean
  attrs: Record<string, Value>
}

export interface Run {
  id: string
  /**
   * Its spans as the trace's tree, walked depth first: the top spans earliest first, each span
   * followed by everything under it, and siblings earliest first (the longer first on a tie). So a
   * span always comes after the one it ran under, even when the clock puts a child first.
   */
  spans: Span[]
  root: Span
  start: number
  dur: number
  kind: 'http' | 'job' | 'other'
  /** "POST /api/goals/{id}/messages", "CalendarFeedScheduler.refresh". */
  label: string
  status: number | null
  error: boolean
  /** Where it came from, as the program's resource names it. */
  service: string
}

const KIND: Span['kind'][] = ['unspecified', 'internal', 'server', 'client', 'producer', 'consumer']

interface OtlpValue {
  stringValue?: string
  intValue?: string | number
  boolValue?: boolean
  doubleValue?: number
  arrayValue?: { values?: OtlpValue[] }
}
interface OtlpSpan {
  traceId: string
  spanId: string
  parentSpanId?: string
  name: string
  kind?: number | string
  startTimeUnixNano: string | number
  endTimeUnixNano: string | number
  attributes?: { key: string; value: OtlpValue }[]
  status?: { code?: number | string }
}
interface ResourceSpans {
  resource?: { attributes?: { key: string; value: OtlpValue }[] }
  scopeSpans?: { scope?: { name?: string }; spans?: OtlpSpan[] }[]
}

const valueOf = (v: OtlpValue): Value =>
  v.stringValue ?? (v.intValue != null ? Number(v.intValue) : (v.boolValue ?? v.doubleValue ?? (v.arrayValue?.values ?? []).map(valueOf).join(' ')))

/** Microseconds from a nanosecond count that may be a string too long for a double. */
const micros = (ns: string | number) => (typeof ns === 'number' ? Math.floor(ns / 1000) : Number(ns.length > 3 ? ns.slice(0, -3) : '0'))

/** The JSON objects in a text: one object, JSON lines, or objects written one after another. */
export function jsonObjects(text: string): unknown[] {
  const out: unknown[] = []
  for (let depth = 0, from = 0, i = 0, str = false; i < text.length; i++) {
    const c = text[i]
    if (str) {
      if (c === '\\') i++
      else if (c === '"') str = false
    } else if (c === '"') str = true
    else if (c === '{' && depth++ === 0) from = i
    else if (c === '}' && --depth === 0) out.push(JSON.parse(text.slice(from, i + 1)))
  }
  return out
}

/**
 * Every span in some OTLP JSON: an export request ({resourceSpans}), Jaeger 2's answer
 * ({result: {resourceSpans}}), or several of either in a row, as a collector's file exporter writes.
 */
export function parseOtlp(input: string | unknown): Span[] {
  const docs = typeof input === 'string' ? jsonObjects(input) : [input]
  const spans: Span[] = []
  for (const doc of docs as { resourceSpans?: ResourceSpans[]; result?: { resourceSpans?: ResourceSpans[] } }[]) {
    for (const rs of doc.resourceSpans ?? doc.result?.resourceSpans ?? []) {
      const service = String((rs.resource?.attributes ?? []).find((a) => a.key === 'service.name')?.value.stringValue ?? '')
      for (const ss of rs.scopeSpans ?? [])
        for (const s of ss.spans ?? []) {
          const start = micros(s.startTimeUnixNano)
          const kind = typeof s.kind === 'number' ? KIND[s.kind] : (String(s.kind ?? '').replace('SPAN_KIND_', '').toLowerCase() as Span['kind'])
          const attrs: Record<string, Value> = Object.fromEntries((s.attributes ?? []).map((a) => [a.key, valueOf(a.value)]))
          if (service) attrs['service.name'] = service
          spans.push({
            trace: s.traceId,
            id: s.spanId,
            parent: s.parentSpanId || null,
            name: s.name,
            kind: kind || 'unspecified',
            scope: ss.scope?.name ?? '',
            start,
            dur: Math.max(0, micros(s.endTimeUnixNano) - start),
            error: s.status?.code === 2 || s.status?.code === 'STATUS_CODE_ERROR',
            attrs,
          })
        }
    }
  }
  return spans
}

const methodOf = (s: Span): { cls: string; fn: string } | null => {
  const a = s.attrs
  if (a['code.function'] && a['code.namespace']) return { cls: String(a['code.namespace']), fn: String(a['code.function']) }
  // newer conventions: code.function.name is the whole "com.acme.Foo.bar"
  const full = a['code.function.name']
  if (typeof full === 'string' && full.includes('.')) return { cls: full.slice(0, full.lastIndexOf('.')), fn: full.slice(full.lastIndexOf('.') + 1) }
  return null
}

const short = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

/** "UserRepository.findByEmail", or null when the span is not on a function. */
export function functionName(s: Span): string | null {
  const m = methodOf(s)
  return m ? `${m.cls.slice(m.cls.lastIndexOf('.') + 1).replace(/.*\$/, '')}.${m.fn}` : null
}

export const isJob = (s: Span) => /scheduling|quartz|jobrunr/.test(s.scope)

/**
 * Every trace as a run, the latest first. Traces with neither a request nor a job at the top and
 * no function in them are left out: those are the program starting (migrations, connection setup).
 */
export function runsOf(spans: Span[]): Run[] {
  const byTrace = new Map<string, Span[]>()
  for (const s of spans) (byTrace.get(s.trace) ?? byTrace.set(s.trace, []).get(s.trace)!).push(s)
  const runs: Run[] = []
  for (const [id, list] of byTrace) {
    // the same span can come twice when two reads overlap
    const one = spanTree([...new Map(list.map((s) => [s.id, s])).values()])
    const root = one[0]
    const http = root.kind === 'server'
    const job = isJob(root)
    if (!http && !job && !one.some((s) => methodOf(s))) continue
    const a = root.attrs
    const status = http ? Number(a['http.response.status_code'] ?? a['http.status_code'] ?? 0) || null : null
    // a loop rather than Math.max(...spans), which runs out of stack on a trace with very many spans
    let end = root.start + root.dur
    for (const s of one) end = Math.max(end, s.start + s.dur)
    runs.push({
      id,
      spans: one,
      root,
      start: root.start,
      dur: end - root.start,
      kind: http ? 'http' : job ? 'job' : 'other',
      label: http ? `${a['http.request.method'] ?? ''} ${a['http.route'] ?? a['url.path'] ?? root.name}`.trim() : (functionName(root) ?? root.name),
      status,
      error: one.some((s) => s.error) || (status != null && status >= 500),
      service: String(a['service.name'] ?? ''),
    })
  }
  return runs.sort((a, b) => b.start - a.start)
}

const earlier = (a: Span, b: Span) => a.start - b.start || b.dur - a.dur

/**
 * One trace's spans in tree order: the spans whose parent is not in the trace first, earliest
 * first, each followed by the spans under it, in the same order, all the way down. Sorting by start
 * time alone is not enough: a child can share its parent's microsecond and duration, and clock skew
 * between threads can even start it before its parent. Each span is taken once, so a span naming
 * one of its own descendants as parent cannot loop; spans caught in such a loop, with no way up to a
 * top span, still come out, at the end, so none is lost.
 */
function spanTree(spans: Span[]): Span[] {
  const ids = new Set(spans.map((s) => s.id))
  const kids = new Map<string, Span[]>()
  const tops: Span[] = []
  for (const s of spans) {
    if (s.parent == null || !ids.has(s.parent)) tops.push(s)
    else (kids.get(s.parent) ?? kids.set(s.parent, []).get(s.parent)!).push(s)
  }
  for (const k of kids.values()) k.sort(earlier)
  const out: Span[] = []
  const seen = new Set<string>()
  // a stack rather than recursion, so a very deep trace cannot run out of call stack
  const walk = (top: Span) => {
    const stack = [top]
    while (stack.length) {
      const s = stack.pop()!
      if (seen.has(s.id)) continue
      seen.add(s.id)
      out.push(s)
      const k = kids.get(s.id)
      if (k) for (let i = k.length - 1; i >= 0; i--) if (!seen.has(k[i].id)) stack.push(k[i])
    }
  }
  for (const s of tops.sort(earlier)) walk(s)
  if (out.length < spans.length) for (const s of [...spans].sort(earlier)) if (!seen.has(s.id)) walk(s)
  return out
}

/** A duration a person reads: "840 µs", "12.4 ms", "1.2 s". */
export function duration(us: number): string {
  if (us < 1000) return `${Math.round(us)} µs`
  if (us < 1e6) return `${(us / 1000).toFixed(us < 1e5 ? 1 : 0)} ms`
  return `${(us / 1e6).toFixed(1)} s`
}

/** One span as a line of the log, without its time. */
export function spanLine(s: Span): string {
  const a = s.attrs
  if (s.kind === 'server') return `${a['http.request.method'] ?? ''} ${a['http.route'] ?? a['url.path'] ?? s.name} → ${a['http.response.status_code'] ?? ''}`.trim()
  const system = a['db.system.name'] ?? a['db.system']
  const stmt = a['db.query.text'] ?? a['db.statement']
  if (system) return `${system}: ${short(String(stmt ?? a['db.operation.name'] ?? a['db.operation'] ?? s.name).replace(/\s+/g, ' '), 110)}`
  if (s.kind === 'client' && a['http.request.method']) return `calls ${a['http.request.method']} ${a['url.full'] ?? a['server.address'] ?? s.name}`
  const fn = functionName(s)
  if (fn) return fn
  if (s.scope.includes('hibernate')) return s.name.replace(/com\.[\w.]+\.(\w+)/, '$1')
  return s.name
}

/** What kind of line it is, for its mark in the log. */
export function spanSort(s: Span): 'request' | 'function' | 'db' | 'call' | 'other' {
  if (s.kind === 'server') return 'request'
  if (s.attrs['db.system.name'] ?? s.attrs['db.system']) return 'db'
  if (s.kind === 'client') return 'call'
  return methodOf(s) ? 'function' : 'other'
}

/**
 * Index ids by the class and method a span names: "com/acme/Foo#bar" for SCIP's
 * "... com/acme/Foo#bar()." and "com/acme/Foo#Inner#bar" for a nested class (Foo$Inner to the JVM).
 */
export function methodKeys(index: Index): Map<string, string> {
  const keys = new Map<string, string>()
  for (const s of index.syms) {
    const descriptor = s.scip.slice(s.scip.lastIndexOf(' ') + 1)
    const m = /^(.*#)([^#]+?)\((?:\+\d+)?\)\.$/.exec(descriptor)
    if (!m) continue
    const key = m[1].replace(/`/g, '') + m[2].replace(/`/g, '')
    if (!keys.has(key)) keys.set(key, s.id)
  }
  return keys
}

const keyOf = (s: Span) => {
  const m = methodOf(s)
  return m ? m.cls.replace(/\./g, '/').replace(/\$/g, '#') + '#' + m.fn : null
}

/** Shorter than this, a function that calls nothing else on the board is left off it. */
export const TINY = 10

export interface Matched {
  /** For each span (in the run's order): the index id of its function, or null. */
  sym: (string | null)[]
  /** For each span: the span that stands for it on the board, itself or the nearest one above it; -1 for none. */
  owner: number[]
  /** For each span: how deep it is in the trace. */
  depth: number[]
  /** The functions on the board, the first to run first, as index ids. */
  order: string[]
  /** Calls between them: `a` ran `b`. */
  links: { a: string; b: string }[]
  /** How many of the spans that name a function were found in the index. */
  found: number
  named: number
}

/**
 * Finds a run's functions in the index. A function shorter than `tiny` µs that runs nothing else
 * on the board stays in the log but off the board, so a dozen helper calls do not bury the steps.
 */
export function matchRun(run: Run, keys: Map<string, string>, tiny = TINY): Matched {
  const n = run.spans.length
  const at = new Map(run.spans.map((s, i) => [s.id, i]))
  const parent = run.spans.map((s) => (s.parent != null && at.has(s.parent) ? at.get(s.parent)! : -1))
  const kids: number[][] = run.spans.map(() => [])
  parent.forEach((p, i) => p >= 0 && kids[p].push(i))
  const depth = new Array<number>(n).fill(0)
  for (let i = 0; i < n; i++) depth[i] = parent[i] >= 0 ? depth[parent[i]] + 1 : 0

  let named = 0
  let found = 0
  const raw = run.spans.map((s) => {
    const key = keyOf(s)
    if (!key) return null
    named++
    const id = keys.get(key) ?? null
    if (id) found++
    return id
  })
  // a span is kept on the board when it is long enough, or something under it is kept
  const keep = new Array<boolean>(n).fill(false)
  for (let i = n - 1; i >= 0; i--) {
    const below = kids[i].some((k) => keep[k])
    keep[i] = !!raw[i] && (below || run.spans[i].dur >= tiny)
  }
  const sym = raw.map((id, i) => (keep[i] ? id : null))
  // runsOf puts a parent before its children, so a parent is always settled before them
  const owner = new Array<number>(n).fill(-1)
  for (let i = 0; i < n; i++) owner[i] = sym[i] ? i : parent[i] >= 0 ? owner[parent[i]] : -1

  const order: string[] = []
  const seen = new Set<string>()
  const links: Matched['links'] = []
  const pairs = new Set<string>()
  for (let i = 0; i < n; i++) {
    const id = sym[i]
    if (!id) continue
    if (!seen.has(id)) {
      seen.add(id)
      order.push(id)
    }
    const up = parent[i] >= 0 ? owner[parent[i]] : -1
    const from = up >= 0 ? sym[up]! : null
    if (from && from !== id && !pairs.has(from + ' ' + id)) {
      pairs.add(from + ' ' + id)
      links.push({ a: from, b: id })
    }
  }
  return { sym, owner, depth, order, links, found, named }
}

/** For each span of a run: whether it is span `root` or ran under it. */
export function under(run: Run, root: number): boolean[] {
  const at = new Map(run.spans.map((s, i) => [s.id, i]))
  const out = run.spans.map((_, i) => i === root)
  // runsOf puts a parent before its children, so a parent is settled before them; `p < i` keeps a
  // span caught in a parent loop from being marked through a parent that comes after it
  run.spans.forEach((s, i) => {
    const p = s.parent != null ? at.get(s.parent) : undefined
    if (p != null && p < i && out[p]) out[i] = true
  })
  return out
}

/** The middle duration of some runs: what one of them usually takes. */
export function median(runs: Run[]): number {
  const d = runs.map((r) => r.dur).sort((a, b) => a - b)
  return d.length ? d[(d.length - 1) >> 1] : 0
}
