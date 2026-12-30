import { describe, expect, it } from 'vitest'
import { duration, functionName, jsonObjects, matchRun, median, methodKeys, parseOtlp, runsOf, spanLine, spanSort, under } from '../src/data/runtime'
import { sample } from './helpers/sample'

const index = sample()
const T0 = 1_700_000_000_000_000 // µs
const str = (key: string, v: string) => ({ key, value: { stringValue: v } })
const int = (key: string, v: number) => ({ key, value: { intValue: String(v) } })
const ns = (us: number) => String(BigInt(T0 + us) * 1000n)
/** One span of OTLP JSON: starts `at` µs in and runs for `dur` µs. */
const span = (trace: string, id: string, parent: string | null, name: string, kind: number, at: number, dur: number, attributes: unknown[] = []) => ({
  traceId: trace,
  spanId: id,
  ...(parent ? { parentSpanId: parent } : {}),
  name,
  kind,
  startTimeUnixNano: ns(at),
  endTimeUnixNano: ns(at + dur),
  attributes,
})
const fn = (cls: string, f: string) => [str('code.namespace', 'dev.example.relay.' + cls), str('code.function', f)]

// POST /v1/messages: the controller relays, the service validates (too quick to show) and saves, which runs SQL
const request = [
  span('t1', 'a', null, 'POST /v1/messages', 2, 0, 9000, [str('http.request.method', 'POST'), str('http.route', '/v1/messages'), int('http.response.status_code', 201)]),
  span('t1', 'b', 'a', 'MessageController.send', 1, 100, 8000, fn('api.MessageController', 'send')),
  span('t1', 'c', 'b', 'MessageService.relay', 1, 200, 7000, fn('service.MessageService', 'relay')),
  span('t1', 'd', 'c', 'MessageService.validate', 1, 300, 4, fn('service.MessageService', 'validate')),
  span('t1', 'e', 'c', 'MessageRepository.save', 1, 400, 5000, fn('store.MessageRepository', 'save')),
  span('t1', 'f', 'e', 'INSERT relay.messages', 3, 500, 3000, [str('db.system.name', 'postgresql'), str('db.query.text', 'insert into messages   (body) values (?)')]),
  span('t1', 'g', 'c', 'Other.thing', 1, 6000, 500, [str('code.namespace', 'org.lib.Other'), str('code.function', 'thing')]),
]
const job = [span('t2', 'j', null, 'MessageService.pending', 1, 20_000, 300, fn('service.MessageService', 'pending'))]
// the program starting: no request, no job, no function
const startup = [span('t3', 's', null, 'SELECT 1', 3, 0, 50, [str('db.system.name', 'postgresql')])]
const resource = (spans: unknown[], scope = 'io.opentelemetry.spring-webmvc-6.0') => ({
  resource: { attributes: [str('service.name', 'relay')] },
  scopeSpans: [{ scope: { name: scope }, spans }],
})
const doc = { resourceSpans: [resource([...request, ...startup]), resource(job, 'io.opentelemetry.spring-scheduling-3.1')] }

const http = (trace: string, id: string) =>
  span(trace, id, null, 'POST /v1/messages', 2, 0, 1000, [str('http.request.method', 'POST'), str('http.route', '/v1/messages'), int('http.response.status_code', 200)])
// relay runs save in the same microsecond for the same time, and the export lists save first
const tie = { resourceSpans: [resource([
  http('t4', 'r'),
  span('t4', 'q', 'p', 'MessageRepository.save', 1, 100, 50, fn('store.MessageRepository', 'save')),
  span('t4', 'p', 'r', 'MessageService.relay', 1, 100, 50, fn('service.MessageService', 'relay')),
])] }
// clock skew: save, under relay, starts 5 µs before relay does; send runs first beside relay
const skew = { resourceSpans: [resource([
  span('t5', 'q', 'p', 'MessageRepository.save', 1, 95, 200, fn('store.MessageRepository', 'save')),
  span('t5', 'p', 'r', 'MessageService.relay', 1, 100, 500, fn('service.MessageService', 'relay')),
  span('t5', 's', 'r', 'MessageController.send', 1, 50, 20, fn('api.MessageController', 'send')),
  http('t5', 'r'),
])] }
// two spans that name each other as parent, which no real trace should do
const loop = { resourceSpans: [resource([
  http('t6', 'r'),
  span('t6', 'x', 'y', 'MessageService.relay', 1, 100, 50, fn('service.MessageService', 'relay')),
  span('t6', 'y', 'x', 'MessageRepository.save', 1, 200, 50, fn('store.MessageRepository', 'save')),
])] }

describe('jsonObjects', () => {
  it('reads objects written one after another, braces in strings and all', () => {
    expect(jsonObjects('{"a":"}{"}\n{"b":{"c":1}} {"d":"\\"{"}')).toEqual([{ a: '}{' }, { b: { c: 1 } }, { d: '"{' }])
  })
})

describe('parseOtlp', () => {
  it('reads an export request and Jaeger 2\'s answer alike', () => {
    const spans = parseOtlp(JSON.stringify(doc))
    expect(spans).toHaveLength(9)
    expect(parseOtlp(JSON.stringify({ result: doc }) + JSON.stringify({ result: doc }))).toHaveLength(18)
    const root = spans[0]
    expect(root).toMatchObject({ trace: 't1', id: 'a', parent: null, kind: 'server', start: T0, dur: 9000, scope: 'io.opentelemetry.spring-webmvc-6.0' })
    expect(root.attrs).toMatchObject({ 'http.response.status_code': 201, 'service.name': 'relay' })
  })
})

describe('runsOf', () => {
  const spans = parseOtlp(doc)
  it('makes a run of each request and timer run, the latest first, and leaves out startup', () => {
    const runs = runsOf(spans)
    expect(runs.map((r) => [r.kind, r.label, r.status, r.dur])).toEqual([
      ['job', 'MessageService.pending', null, 300],
      ['http', 'POST /v1/messages', 201, 9000],
    ])
    expect(runs[1].spans.map((s) => s.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
  })
  it('takes a span read twice once', () => {
    expect(runsOf([...spans, ...spans])[1].spans).toHaveLength(7)
  })
  it('puts a parent before its children when they tie on time or the clock skews', () => {
    const [t] = runsOf(parseOtlp(tie))
    expect(t.spans.map((s) => s.id)).toEqual(['r', 'p', 'q'])
    expect(t.root.id).toBe('r')
    const [k] = runsOf(parseOtlp(skew))
    expect(k.spans.map((s) => s.id)).toEqual(['r', 's', 'p', 'q'])
    expect([k.root.id, k.start, k.dur]).toEqual(['r', T0, 1000])
  })
  it('takes each span once when two name each other as parent', () => {
    const [l] = runsOf(parseOtlp(loop))
    expect(l.spans.map((s) => s.id)).toEqual(['r', 'x', 'y'])
  })
})

describe('lines', () => {
  const [a, b, , , , f] = parseOtlp(doc)
  it('reads each span as a line', () => {
    expect(spanLine(a)).toBe('POST /v1/messages → 201')
    expect(spanLine(b)).toBe('MessageController.send')
    expect(spanLine(f)).toBe('postgresql: insert into messages (body) values (?)')
    expect([a, b, f].map(spanSort)).toEqual(['request', 'function', 'db'])
    expect(functionName(f)).toBeNull()
  })
  it('gives times a person reads', () => {
    expect([840, 12_400, 250_000, 1_234_000].map(duration)).toEqual(['840 µs', '12.4 ms', '250 ms', '1.2 s'])
  })
})

describe('matchRun', () => {
  const keys = methodKeys(index)
  const id = (q: string) => index.syms.find((s) => s.scip.includes(q))!.id
  it('keys methods by class and name', () => {
    expect(keys.get('dev/example/relay/service/MessageService#relay')).toBe(id('MessageService#relay'))
  })
  it('finds the functions that ran, in order, with the calls between them', () => {
    const run = runsOf(parseOtlp(doc))[1]
    const m = matchRun(run, keys)
    expect(m.order).toEqual([id('#send'), id('#relay'), id('#save')])
    expect(m.links).toEqual([
      { a: id('#send'), b: id('#relay') },
      { a: id('#relay'), b: id('#save') },
    ])
    // five spans name a function; four are in the index, and the 4 µs validate stays off the board
    expect([m.named, m.found]).toEqual([5, 4])
    expect(m.sym[3]).toBeNull()
    // the SQL belongs to save; the request has no function above it
    expect(m.owner).toEqual([-1, 1, 2, 2, 4, 4, 2])
    expect(m.depth).toEqual([0, 1, 2, 3, 3, 4, 3])
  })
  it('settles depth and owner parent first when spans tie or the clock skews', () => {
    const t = matchRun(runsOf(parseOtlp(tie))[0], keys)
    expect(t.depth).toEqual([0, 1, 2])
    expect(t.owner).toEqual([-1, 1, 2])
    expect(t.order).toEqual([id('#relay'), id('#save')])
    expect(t.links).toEqual([{ a: id('#relay'), b: id('#save') }])
    const k = matchRun(runsOf(parseOtlp(skew))[0], keys)
    expect(k.depth).toEqual([0, 1, 1, 2])
    expect(k.owner).toEqual([-1, 1, 2, 3])
    expect(k.order).toEqual([id('#send'), id('#relay'), id('#save')])
    expect(k.links).toEqual([{ a: id('#relay'), b: id('#save') }])
  })
  it('keeps a quick function when one it calls is kept', () => {
    const run = runsOf(parseOtlp(doc))[1]
    expect(matchRun(run, keys, 100_000).order).toEqual([])
    expect(matchRun(run, keys, 0).order).toContain(id('#validate'))
  })
})

describe('under', () => {
  it('marks a span and everything that ran under it', () => {
    const run = runsOf(parseOtlp(doc))[1]
    // under relay (c): validate, save, its SQL and the library call
    expect(under(run, 2)).toEqual([false, false, true, true, true, true, true])
    expect(under(run, 4)).toEqual([false, false, false, false, true, true, false])
  })
  it('follows a child that ties with its parent or starts before it', () => {
    expect(under(runsOf(parseOtlp(tie))[0], 1)).toEqual([false, true, true])
    const skewed = runsOf(parseOtlp(skew))[0]
    expect(under(skewed, 2)).toEqual([false, false, true, true])
    expect(under(skewed, 1)).toEqual([false, true, false, false])
  })
  it('gives the middle duration', () => {
    const runs = runsOf(parseOtlp(doc))
    expect(median(runs)).toBe(300)
    expect(median([])).toBe(0)
  })
})
