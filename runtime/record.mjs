// Saves the runs Jaeger holds for a service as an OTLP JSON file the board can replay, with no
// trace viewer running: public/data/runtime.json by default, which git ignores, because spans
// carry SQL and addresses from whatever the program was doing.
//
//   node runtime/record.mjs [service] [--minutes 30] [--out public/data/runtime.json]
//
// Startup noise (traces with no request, job or function in them) is left out, and so are the
// attributes of the machine it ran on. Reads Jaeger 2's /api/v3 at http://localhost:16686 (JAEGER).

import { writeFileSync } from 'node:fs'
import { parseOtlp, runsOf } from '../src/data/runtime.ts'

const JAEGER = process.env.JAEGER ?? 'http://localhost:16686'
const args = process.argv.slice(2)
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const service = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')) ?? 'mordi-backend'
const minutes = Number(opt('--minutes') ?? 30)
const out = opt('--out') ?? new URL('../public/data/runtime.json', import.meta.url).pathname

const now = Date.now()
const q = new URLSearchParams({
  'query.service_name': service,
  'query.start_time_min': new Date(now - minutes * 60e3).toISOString(),
  'query.start_time_max': new Date(now + 60e3).toISOString(),
  'query.num_traces': '2000',
})
const res = await fetch(`${JAEGER}/api/v3/traces?${q}`)
if (!res.ok) throw new Error(`Jaeger answered ${res.status}: ${await res.text()}`)
const runs = runsOf(parseOtlp(await res.text()))

// back to OTLP: one resource per service, one scope per instrumentation
const attr = (key, v) => ({ key, value: typeof v === 'number' ? (Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v }) : typeof v === 'boolean' ? { boolValue: v } : { stringValue: String(v) } })
const KIND = { unspecified: 0, internal: 1, server: 2, client: 3, producer: 4, consumer: 5 }
const byService = new Map()
for (const run of runs)
  for (const s of run.spans) {
    const svc = String(s.attrs['service.name'] ?? service)
    const scopes = byService.get(svc) ?? byService.set(svc, new Map()).get(svc)
    const list = scopes.get(s.scope) ?? scopes.set(s.scope, []).get(s.scope)
    const { ['service.name']: _, ...rest } = s.attrs
    list.push({
      traceId: s.trace,
      spanId: s.id,
      ...(s.parent && { parentSpanId: s.parent }),
      name: s.name,
      kind: KIND[s.kind] ?? 0,
      startTimeUnixNano: `${s.start}000`,
      endTimeUnixNano: `${s.start + s.dur}000`,
      attributes: Object.entries(rest).map(([k, v]) => attr(k, v)),
      ...(s.error && { status: { code: 2 } }),
    })
  }
const doc = {
  resourceSpans: [...byService].map(([svc, scopes]) => ({
    resource: { attributes: [attr('service.name', svc)] },
    scopeSpans: [...scopes].map(([name, spans]) => ({ scope: { name }, spans })),
  })),
}
writeFileSync(out, JSON.stringify(doc))
const spans = runs.reduce((n, r) => n + r.spans.length, 0)
console.log(`wrote ${out}: ${runs.length} runs (${runs.filter((r) => r.kind === 'http').length} requests, ${runs.filter((r) => r.kind === 'job').length} jobs), ${spans} spans`)
