// Reading runs from Jaeger and writing them as a recording: OTLP JSON the board replays with no
// trace viewer running. Spans carry SQL and addresses from whatever the program was doing, which is
// why recordings live in public/data/, which git ignores.

import { writeFileSync } from 'node:fs'
import { parseOtlp, runsOf } from '../../src/data/runtime.ts'

/** Every run Jaeger 2 (/api/v3) holds for these services that started after `since` (ms). */
export async function readRuns(jaeger, services, since) {
  const spans = []
  for (const service of services) {
    const q = new URLSearchParams({
      'query.service_name': service,
      'query.start_time_min': new Date(since).toISOString(),
      'query.start_time_max': new Date(Date.now() + 60e3).toISOString(),
      'query.num_traces': '2000',
    })
    const res = await fetch(`${jaeger}/api/v3/traces?${q}`)
    // Jaeger 2 answers 404 when nothing started in the window
    if (res.status === 404) continue
    if (!res.ok) throw new Error(`Jaeger answered ${res.status}: ${await res.text()}`)
    spans.push(...parseOtlp(await res.text()))
  }
  return runsOf(spans)
}

const attr = (key, v) => ({ key, value: typeof v === 'number' ? (Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v }) : typeof v === 'boolean' ? { boolValue: v } : { stringValue: String(v) } })
const KIND = { unspecified: 0, internal: 1, server: 2, client: 3, producer: 4, consumer: 5 }

/**
 * Runs back to OTLP JSON: one resource per service, one scope per instrumentation. Only
 * service.name is kept of the resource, so the machine it ran on (host, process, OS) stays out.
 */
export function toOtlp(runs) {
  const byService = new Map()
  for (const run of runs)
    for (const s of run.spans) {
      const svc = String(s.attrs['service.name'] ?? run.service)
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
  return {
    resourceSpans: [...byService].map(([svc, scopes]) => ({
      resource: { attributes: [attr('service.name', svc)] },
      scopeSpans: [...scopes].map(([name, spans]) => ({ scope: { name }, spans })),
    })),
  }
}

/**
 * Why nothing should be written, when Jaeger held no runs: an empty recording would replace a good
 * one and show a board with nothing to replay. Null when there are runs.
 */
export function noRuns(runs, services, jaeger) {
  if (runs.length) return null
  return `no traces from ${services.join(', ')} at ${jaeger}; possible causes: the agent did not load, the service name differs, nothing was requested. Nothing was written (--force writes it anyway).`
}

/** Writes the runs to `out` and says what went in. */
export function save(runs, out) {
  writeFileSync(out, JSON.stringify(toOtlp(runs)))
  const spans = runs.reduce((n, r) => n + r.spans.length, 0)
  const n = (k) => runs.filter((r) => r.kind === k).length
  return `${runs.length} runs (${n('http')} requests, ${n('job')} timer runs), ${spans} spans`
}
