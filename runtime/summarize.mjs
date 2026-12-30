// Prints the traces Jaeger holds for a service as indented, plain-English lines, plus a tally
// of what kinds of span came through. This is the first try at the span -> log line format.
//
//   node runtime/summarize.mjs [service] [--minutes 60] [--json out.json]
//
// Reads Jaeger 2's query API (/api/v3, OTLP-shaped JSON) at http://localhost:16686; set JAEGER
// to use another address.

const JAEGER = process.env.JAEGER ?? 'http://localhost:16686'
const args = process.argv.slice(2)
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const service = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')) ?? 'mordi-backend'
const minutes = Number(opt('--minutes') ?? 60)
const jsonOut = opt('--json')

const now = Date.now()
const q = new URLSearchParams({
  'query.service_name': service,
  'query.start_time_min': new Date(now - minutes * 60e3).toISOString(),
  'query.start_time_max': new Date(now + 60e3).toISOString(),
  'query.num_traces': '1000',
})
const res = await fetch(`${JAEGER}/api/v3/traces?${q}`)
if (!res.ok) throw new Error(`Jaeger answered ${res.status}: ${await res.text()}`)
// The body may be several JSON objects in a row (a streamed response): read each one.
const text = await res.text()
const chunks = []
for (let depth = 0, start = 0, i = 0, str = false; i < text.length; i++) {
  const c = text[i]
  if (str) {
    if (c === '\\') i++
    else if (c === '"') str = false
  } else if (c === '"') str = true
  else if (c === '{' && depth++ === 0) start = i
  else if (c === '}' && --depth === 0) chunks.push(JSON.parse(text.slice(start, i + 1)))
}

const value = (v) => v.stringValue ?? (v.intValue != null ? Number(v.intValue) : v.boolValue ?? v.doubleValue ?? JSON.stringify(v))
const KIND = { 1: 'internal', 2: 'server', 3: 'client', 4: 'producer', 5: 'consumer' }
const spans = []
for (const c of chunks)
  for (const rs of c.result?.resourceSpans ?? [])
    for (const ss of rs.scopeSpans ?? [])
      for (const s of ss.spans ?? [])
        spans.push({
          trace: s.traceId,
          id: s.spanId,
          parent: s.parentSpanId || null,
          name: s.name,
          kind: KIND[s.kind] ?? String(s.kind).replace('SPAN_KIND_', '').toLowerCase(),
          scope: ss.scope?.name ?? '',
          start: Number(BigInt(s.startTimeUnixNano) / 1000n),
          us: Number((BigInt(s.endTimeUnixNano) - BigInt(s.startTimeUnixNano)) / 1000n),
          thread: null,
          error: s.status?.code === 2 || s.status?.code === 'STATUS_CODE_ERROR',
          a: Object.fromEntries((s.attributes ?? []).map((x) => [x.key, value(x.value)])),
        })

const ms = (us) => (us >= 1000 ? `${(us / 1000).toFixed(us >= 1e5 ? 0 : 1)} ms` : `${us} µs`)
const short = (s, n = 96) => (s.length > n ? s.slice(0, n - 1) + '…' : s)

/** What kind of thing a span stands for, for the tally. */
function sort(s) {
  const a = s.a
  if (s.kind === 'server') return 'HTTP request in'
  if (a['db.system.name'] ?? a['db.system']) return `${a['db.system.name'] ?? a['db.system']} call`
  if (s.kind === 'client' && a['http.request.method']) return 'HTTP request out'
  if (a['code.function.name'] || a['code.function']) return 'controller / method'
  return `${s.kind}: ${s.scope.replace('io.opentelemetry.', '')}`
}

/** One span as a line a person can read. */
function line(s) {
  const a = s.a
  const time = ms(s.us)
  const err = s.error ? '  ✗' : ''
  if (s.kind === 'server') return `${a['http.request.method'] ?? ''} ${a['http.route'] ?? a['url.path'] ?? s.name} → ${a['http.response.status_code'] ?? ''} (${time})${err}`
  const stmt = a['db.query.text'] ?? a['db.statement']
  const system = a['db.system.name'] ?? a['db.system']
  if (stmt) return `${system}: ${short(String(stmt).replace(/\s+/g, ' '))} (${time})${err}`
  if (system) return `${system}: ${a['db.operation.name'] ?? a['db.operation'] ?? s.name} (${time})${err}`
  if (s.kind === 'client' && a['http.request.method']) return `calls ${a['http.request.method']} ${a['url.full'] ?? a['server.address'] ?? ''} (${time})${err}`
  const fn = a['code.function.name'] ?? (a['code.function'] ? `${String(a['code.namespace'] ?? '').split('.').pop()}.${a['code.function']}` : null)
  if (fn) return `${fn} (${time})${err}`
  return `${s.name} [${s.kind}] (${time})${err}`
}

const byTrace = new Map()
for (const s of spans) (byTrace.get(s.trace) ?? byTrace.set(s.trace, []).get(s.trace)).push(s)
const traces = [...byTrace.values()].sort((x, y) => Math.min(...x.map((s) => s.start)) - Math.min(...y.map((s) => s.start)))

const tally = new Map()
const out = []
for (const list of traces) {
  const ids = new Set(list.map((s) => s.id))
  const kids = new Map()
  const roots = []
  for (const s of list) {
    tally.set(sort(s), (tally.get(sort(s)) ?? 0) + 1)
    if (s.parent && ids.has(s.parent)) (kids.get(s.parent) ?? kids.set(s.parent, []).get(s.parent)).push(s)
    else roots.push(s)
  }
  const lines = []
  const walk = (s, depth) => {
    lines.push('  '.repeat(depth) + line(s))
    for (const k of (kids.get(s.id) ?? []).sort((x, y) => x.start - y.start)) walk(k, depth + 1)
  }
  for (const r of roots.sort((x, y) => x.start - y.start)) walk(r, 0)
  out.push({ trace: list[0].trace, spans: list, lines })
  console.log(`\n# ${list[0].trace.slice(0, 8)}  ${list.length} span${list.length === 1 ? '' : 's'}${roots.length > 1 ? `, ${roots.length} roots` : ''}`)
  for (const l of lines) console.log(l)
}
console.log(`\n${traces.length} traces, ${spans.length} spans. By kind:`)
for (const [k, n] of [...tally].sort((x, y) => y[1] - x[1])) console.log(`  ${String(n).padStart(5)}  ${k}`)
if (jsonOut) (await import('node:fs')).writeFileSync(jsonOut, JSON.stringify(out, null, 2))
