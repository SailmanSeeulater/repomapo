import type { Lib, Pos, RawFile, RawSymbol } from '../types'
import { finder, type Setting } from './find-mod'
import type { P } from './ir'
import { extCall, hintsOf, libCall, libGet, NORM, unwrapped } from './lib-mod'
import type { Cls, Fld, Fn, Mod, Param, Pat, Prop, T, X } from './mod-ir'
import { bound } from './read-ts'

/**
 * Finds out what every name means in TypeScript, JavaScript and Python. Nothing is run and nothing is
 * installed: a name's value is worked out from what is put in it, a function's result from what it
 * returns, a callback's parameters from who calls it, and written types are followed where there are
 * any. The code is gone through three times: twice to learn what is passed to what, once to write
 * the references down. What cannot be told is left out.
 */

export type V =
  | { k: 'cls'; c: Cl }
  | { k: 'inst'; c: Cl; a: (V | null)[] }
  | { k: 'fn'; f: Fu; self?: V; env?: Env }
  /** A function type. `fld`: the field it was read from, whose functions are known by now. */
  | { k: 'sig'; t: Extract<T, { k: 'fn' }>; sc: Sc; env: Env; fld?: Fd }
  | { k: 'obj'; o: Ob }
  | { k: 'mod'; m: Mo | null; path: string; at: Mo }
  /** A library's value of a known sort: Array, Map, Promise, string... `id` tells one router from another. */
  | { k: 'lib'; n: string; a: (V | null)[]; id?: object }
  /** A library's own name, not called yet. */
  | { k: 'ext'; n: string; from: string | null }
  | { k: 'tup'; a: (V | null)[] }
  | { k: 'or'; a: V[] }
  | { k: 'var'; v: object }
export type Env = Map<object, V | null>

interface Cell { memo?: V | null; busy?: boolean }
interface Bind extends Cell {
  sym: RawSymbol | null
  src: (() => V | null)[]
  got: V[]
  to?: () => Bind | null
  lib?: { n: string; from: string }
  /** The string it is, when it is written as one. */
  str?: string
}
/** What a name stands for as a type. */
interface TB { c?: Cl; al?: Al; par?: object; to?: () => TB | null }
interface Al extends Cell { d: Extract<X, { k: 'alias' }>; sc: Sc; pars: object[]; sym: RawSymbol }
export interface Sc {
  up: Sc | null
  vals: Map<string, Bind>
  types: Map<string, TB>
  /** What `this` is, where a class's own code is read; in a function it is the function's. */
  self?: V | null
  fn: Fu | null
  mo: Mo
  tag: string
  kids: Map<object, unknown>
}
export interface Mo { d: Mod; no: number; sc: Sc; exp: Map<string, { n: string; from: string | null; b?: Bind }>; stars: string[]; cjs: { e: X; sc: Sc } | null }
export interface Fu {
  d: Fn
  sc: Sc
  self?: V
  in?: Sc
  ret: Cell
  got: V[][]
  hint?: (V | null)[]
  params: Bind[]
  walked: number
  ext: Map<string, Bind>
  proto?: Ob
  cls?: Cl
}
export interface Fd extends Cell { d: Fld; c: Cl; sym: RawSymbol | null; by: Set<RawSymbol> }
export interface Cl {
  d: Cls
  sc: Sc
  sym: RawSymbol | null
  pars: object[]
  flds: Map<string, Fd>
  funs: Map<string, Fn[]>
  ups?: V[]
  ext: Map<string, Bind>
  walked: number
}
export interface Ob { ps: Prop[]; sc: Sc; vals: Map<string, Bind & { p?: Prop }>; more: X[]; ext: Map<string, Bind> }
interface Hit { sym: RawSymbol | null; v: () => V | null; fd?: Fd }
/** What the code around expects: a value of this type, or a function given these. */
export interface Want { v?: V | null; ps?: (V | null)[] }

export const lib = (n: string, ...a: (V | null)[]): V => ({ k: 'lib', n, a })
const MANY = 4

export interface Out { files: RawFile[]; symbols: RawSymbol[]; libs: Lib[]; stats: { calls: number; linked: number; guessed: number } }

export function linkModules(files: { ir: Mod; lines: string[] }[], settings: Setting[] = [], ns = ''): Out {
  const stats = { calls: 0, linked: 0, guessed: 0 }
  const symbols: RawSymbol[] = []
  const ids = new Set<string>()
  /** By language too: Python does not call into JavaScript. */
  const byName = new Map<string, Set<RawSymbol>>()
  const find = finder(files.map((f) => f.ir), settings)
  let mode: 'ask' | 'learn' | 'write' = 'ask'
  let round = 0, depth = 0

  const symbol = (desc: string, name: string, kind: string, no: number, p: P, body: RawSymbol['body']): RawSymbol => {
    let id = ns + desc
    for (let i = 2; ids.has(id); i++) id = `${ns}copy${i}/${desc}`
    ids.add(id)
    const s: RawSymbol = { id, name, kind, def: { file: no, line: p[0], col: p[1], len: p[2] }, body, refs: [] }
    symbols.push(s)
    return s
  }
  const quote = (n: string) => (/^[\w$]+$/.test(n) ? n : '`' + n + '`')

  // ---------- values that are worked out once ----------
  const cells = new Set<Cell>()
  const ask = <R,>(f: () => R): R => {
    const was = mode
    mode = 'ask'
    try {
      return f()
    } finally {
      mode = was
    }
  }
  const once = (c: Cell, f: () => V | null): V | null => {
    if (c.memo !== undefined) return c.memo
    if (c.busy || depth > 90) return null
    c.busy = true
    depth++
    try {
      c.memo = ask(f)
    } finally {
      c.busy = false
      depth--
    }
    cells.add(c)
    return c.memo
  }
  const forget = () => {
    for (const c of cells) c.memo = undefined
    cells.clear()
    for (const c of classes) c.ups = undefined
  }
  const classes: Cl[] = []

  const keyOf = (v: V): unknown => (v.k === 'fn' ? v.f : v.k === 'inst' || v.k === 'cls' ? v.c : v.k === 'obj' ? v.o : v.k === 'lib' || v.k === 'ext' ? (v.k === 'lib' && v.id) || v.k + v.n : v.k === 'var' ? v.v : v.k === 'mod' ? (v.m ?? v.path) : v.k === 'sig' ? v.t : v)
  const either = (vs: (V | null)[]): V | null => {
    const out: V[] = [], seen = new Map<unknown, V>()
    for (const v of vs.flatMap((x) => (x?.k === 'or' ? x.a : [x]))) {
      if (!v) continue
      const key = keyOf(v), had = seen.get(key)
      if (had) {
        // [] and [thing]: the one that says more
        if (v.k === 'lib' && had.k === 'lib' && !had.a.some(Boolean) && v.a.some(Boolean)) {
          out[out.indexOf(had)] = v
          seen.set(key, v)
        }
        continue
      }
      seen.set(key, v)
      out.push(v)
    }
    return out.length > 1 ? { k: 'or', a: out.slice(0, 8) } : (out[0] ?? null)
  }
  const add = (to: V[], v: V | null) => {
    for (const x of v?.k === 'or' ? v.a : [v]) if (x && x.k !== 'var' && to.length < MANY && !to.some((y) => keyOf(y) === keyOf(x) && !(y.k === 'lib' && !y.a.some(Boolean)))) to.push(x)
  }

  // ---------- writing down ----------
  const libs = new Map<string, Lib & { no: number }>()
  const libLines = files.map(() => new Map<number, Set<number>>())
  const noteLib = (l: { n: string; from: string }, no: number, line: number) => {
    if (mode !== 'write' || !line) return
    const key = l.from + ':' + l.n
    const x = libs.get(key) ?? libs.set(key, { name: l.n, pkg: l.from, uses: 0, no: libs.size }).get(key)!
    x.uses++
    ;(libLines[no].get(line) ?? libLines[no].set(line, new Set()).get(line)!).add(x.no)
  }
  const emit = (s: RawSymbol | null | undefined, no: number, p: P) => {
    if (!s || mode !== 'write' || !p[0] || (s.def.file === no && s.def.line === p[0] && s.def.col === p[1])) return
    s.refs.push({ file: no, line: p[0], col: p[1], len: p[2] })
  }

  // ---------- scopes ----------
  const scope = (up: Sc | null, over: Partial<Sc> & { mo?: Mo } = {}): Sc => ({ up, vals: new Map(), types: new Map(), fn: up?.fn ?? null, mo: up?.mo as Mo, tag: up?.tag ?? '', kids: new Map(), ...over })
  const kid = (sc: Sc, node: Extract<X, { k: 'block' }>): Sc => {
    const had = sc.kids.get(node) as Sc | undefined
    if (had) return had
    const s = scope(sc)
    sc.kids.set(node, s)
    hoist(node.es, s)
    return s
  }
  const selfOf = (sc: Sc | null): V | null => {
    for (let s = sc; s; s = s.up) {
      if (s.self !== undefined) return s.self
      if (s.fn?.in !== s || s.fn.d.arrow) continue
      if (s.fn.self) return s.fn.self
      if (s.mo.d.lang === 'ts') return null
    }
    return null
  }
  const bindOf = (n: string, sc: Sc | null): Bind | null => {
    for (let s = sc; s; s = s.up) {
      const b = s.vals.get(n)
      if (b) return b
    }
    return null
  }
  const typeOf = (n: string, sc: Sc | null): TB | null => {
    for (let s = sc; s; s = s.up) {
      const b = s.types.get(n)
      if (b) return b
    }
    return null
  }
  const last = (b: Bind): Bind => {
    for (let i = 0; i < 12 && b.to; i++) {
      const x = b.to()
      if (!x || x === b) return b
      b = x
    }
    return b
  }
  const held = (b0: Bind): V | null => {
    const b = last(b0)
    return once(b, () => {
      for (const s of b.src) {
        const v = s()
        if (v && !(v.k === 'lib' && b.src.length > 1 && !v.a.some(Boolean) && /^(Array|Map|Set)$/.test(v.n))) return v
      }
      return either([...b.src.slice(0, 1).map((s) => s()), ...b.got]) ?? (b.lib ? { k: 'ext', n: b.lib.n, from: b.lib.from } : null)
    })
  }
  const bind = (sc: Sc, n: string, sym: RawSymbol | null, src?: () => V | null): Bind => {
    const had = sc.vals.get(n)
    if (had && !had.to) {
      if (src) had.src.push(src)
      had.sym ??= sym
      return had
    }
    const b: Bind = { sym, src: src ? [src] : [], got: [] }
    sc.vals.set(n, b)
    return b
  }

  const fnSyms = new Map<Fn, RawSymbol>()
  const symOf = (d: Fn, sc: Sc): RawSymbol | null => {
    if (!d.own) return null
    const had = fnSyms.get(d)
    if (had) return had
    const s = symbol(`${sc.tag}${quote(d.n)}().`, d.n, d.kind, sc.mo.no, d.p, d.body)
    fnSyms.set(d, s)
    if (d.kind === 'method' && !d.bare) {
      const key = `${sc.mo.d.lang} ${d.n}`
      ;(byName.get(key) ?? byName.set(key, new Set()).get(key)!).add(s)
    }
    return s
  }
  const closure = (d: Fn, sc: Sc, self?: V, cls?: Cl): Fu => {
    const had = sc.kids.get(d) as Fu | undefined
    if (had) return had
    const f: Fu = { d, sc, self, ret: {}, got: [], params: [], walked: 0, ext: new Map(), cls }
    sc.kids.set(d, f)
    symOf(d, sc)
    return f
  }
  /** The inside of a function: its parameters and what it declares. */
  const inside = (f: Fu): Sc => {
    if (f.in) return f.in
    const s = scope(f.sc, { fn: f, tag: f.d.own ? `${f.sc.tag}${quote(f.d.n)}/` : f.sc.tag })
    f.in = s
    for (const n of f.d.tps) s.types.set(n, { par: {} })
    f.d.ps.forEach((p, i) => f.params.push(...pattern(p.pat, () => passed(f, i), s, null, false)))
    hoist(f.d.code, s)
    return s
  }
  const passed = (f: Fu, i: number): V | null => {
    const p = f.d.ps[i], s = inside(f)
    if (f.d.self && i === 0) return f.self ?? null
    if (p.t) {
      const t = typ(p.t, s)
      if (t) return p.rest && s.mo.d.lang === 'python' ? lib('Array', t) : t
    }
    const got = either([f.hint?.[i] ?? null, ...(f.got[i] ?? [])])
    if (got) return p.rest ? lib('Array', got) : got
    return p.e ? val(p.e, s) : null
  }

  /** A name for each part of a pattern; what is in it is found when somebody asks. */
  function pattern(p: Pat, from: () => V | null, sc: Sc, sym: ((n: string, p: P) => RawSymbol | null) | null, more: boolean): Bind[] {
    switch (p.k) {
      case 'id':
        return [bind(sc, p.n, sym?.(p.n, p.p) ?? null, from)]
      case 'or':
        return pattern(p.v, () => from() ?? val(p.e, sc), sc, sym, more)
      case 'obj': {
        const out = p.ps.flatMap((x) => pattern(x.v, () => { const o = from(); return o && valueAt(o, x.n) }, sc, sym, more))
        return p.rest ? [...out, ...pattern(p.rest, from, sc, sym, more)] : out
      }
      case 'arr': {
        const out = p.es.flatMap((x, i) => (x ? pattern(x, () => { const o = from(); return o && nth(o, i) }, sc, sym, more) : []))
        return p.rest ? [...out, ...pattern(p.rest, () => { const o = from(); return o && lib('Array', elem(o)) }, sc, sym, more)] : out
      }
      case 'ex':
        return []
    }
  }

  /** The function a constant was named after, when it was handed to something first: `const A = memo(() => ...)`. */
  const namesake = (e: X | null, p: P): Fn | null => {
    if (!e) return null
    if (e.k === 'fn') return e.d.p[0] === p[0] && e.d.p[1] === p[1] && e.d.own ? e.d : null
    if (e.k === 'as' || e.k === 'wait') return namesake(e.e, p)
    if (e.k === 'call') {
      for (const a of e.args) {
        const hit = namesake(a, p)
        if (hit) return hit
      }
      return namesake(e.f, p)
    }
    return null
  }
  const bare = (e: X | null): X | null => (e?.k === 'as' ? bare(e.e) : e?.k === 'call' && e.args.length === 1 && e.f.k === 'get' && /^(freeze|seal)$/.test(e.f.n) ? bare(e.args[0]) : e)

  /** Everything the statements of a scope declare, whatever the order they are in. */
  function hoist(es: X[], sc: Sc) {
    const top = !sc.fn && sc.up === null
    const { no } = sc.mo
    const flat = (xs: X[], to: X[] = []): X[] => {
      for (const x of xs) {
        if (x.k === 'all') flat(x.es, to)
        else if (x.k === 'ret' && x.e && sc.mo.d.lang === 'python') flat([x.e], to)
        else to.push(x)
      }
      return to
    }
    const list = flat(es), first = new Set<string>()
    const whole = new Set(list.flatMap((x) => (x.k === 'fn' && !x.d.bare ? [x.d.n] : [])))
    for (const e of list) {
      if (e.k === 'fn') {
        if (!e.d.n) continue
        // an overload's signatures stand for the function that carries them out
        if (e.d.bare && (whole.has(e.d.n) || first.has(e.d.n))) {
          e.d.own = false
          continue
        }
        first.add(e.d.n)
        const f = closure(e.d, sc)
        bind(sc, e.d.n, symOf(e.d, sc), () => decorated(f))
      } else if (e.k === 'cls') {
        const c = classOf(e.d, sc)
        if (e.d.kind !== 'interface') bind(sc, e.d.n, c.sym, () => ({ k: 'cls', c }))
        if (!sc.types.has(e.d.n)) sc.types.set(e.d.n, { c })
      } else if (e.k === 'alias') {
        const sym = symbol(`${sc.tag}${quote(e.n)}#`, e.n, e.t.k === 'shape' ? 'interface' : 'type', no, e.p, e.body)
        const pars = e.tps.map(() => ({})), inner = scope(sc)
        e.tps.forEach((n, i) => inner.types.set(n, { par: pars[i] }))
        sc.types.set(e.n, { al: { d: e, sc: inner, pars, sym } })
      } else if (e.k === 'space') {
        const s = scope(sc, { tag: `${sc.tag}${quote(e.n)}/` })
        hoist(e.code, s)
        sc.kids.set(e, s)
        const o: Ob = { ps: [], sc: s, vals: s.vals, more: [], ext: new Map() }
        bind(sc, e.n, null, () => ({ k: 'obj', o }))
        spaces.set(o, s)
        for (const [n, t] of s.types) if (!sc.types.has(e.n + '.' + n)) sc.types.set(e.n + '.' + n, t)
      } else if (e.k === 'var') {
        const own = e.pat.k === 'id' ? namesake(e.e, e.pat.p) : null
        const as = bare(e.e)
        const sym = own ? () => symOf(own, sc) : top && !taking(e.e) ? (n: string, p: P) => (p[0] ? symbol(`${sc.tag}${quote(n)}.`, n, as?.k === 'obj' && as.ps.some((x) => x.n != null && x.e.k === 'fn' && x.e.d.own) ? 'object' : 'property', no, p, e.body) : null) : null
        const seen = new Map<string, RawSymbol | null>()
        const from = () => {
          const v = e.t ? typ(e.t, sc) : null
          if (v && !(v.k === 'lib' && !v.a.some(Boolean))) return v
          const got = e.e ? val(e.e, sc) : null
          if (own && (!got || got.k === 'ext' || (got.k === 'lib' && got.n === '?'))) return { k: 'fn', f: closure(own, homeOf(own, sc)) } satisfies V
          return got ?? v
        }
        pattern(e.pat, from, sc, sym && ((n, p) => { const had = sc.vals.get(n)?.sym ?? seen.get(n); if (had) return had; const s = sym(n, p); seen.set(n, s); return s }), true)
      } else if (e.k === 'imp') {
        const { mo } = sc
        const target = () => find(e.from, mo.d)
        if (e.all) {
          stars.set(sc, [...(stars.get(sc) ?? []), e.from])
          const m = target(), them = m && byMod.get(m)
          if (them) for (const n of names(them)) if (!sc.vals.has(n)) sc.vals.set(n, { sym: null, src: [], got: [], to: () => valueOut(them, n) })
          continue
        }
        const b: Bind = { sym: null, src: [], got: [], lib: { n: e.n === '*' || e.n === 'default' ? e.as : e.n, from: e.from } }
        if (e.n === '*') {
          const m = target(), to = m && byMod.get(m)
          if (to || mo.d.lang === 'python') b.src.push(() => (to || partly(e.from, mo) ? { k: 'mod', m: to || null, path: e.from, at: mo } : null))
        } else {
          b.to = () => {
            const m = target(), them = m && byMod.get(m)
            return (them && valueOut(them, e.n)) || null
          }
          // `from . import views`: a module, not a name in one
          b.src.push(() => { const m = mo.d.lang === 'python' ? find(e.from + (/\.$/.test(e.from) ? '' : '.') + e.n, mo.d) : null, to = m && byMod.get(m); return to ? { k: 'mod', m: to, path: e.n, at: mo } : null })
        }
        sc.vals.set(e.as, b)
        sc.types.set(e.as, { to: () => { const m = target(), them = m && byMod.get(m); return them ? typeOut(them, e.n) : null } })
      } else if (e.k === 'exp') {
        const { mo } = sc
        if (e.e) mo.exp.set(e.as, { n: e.n, from: null, b: { sym: e.e.k === 'fn' ? symOf(e.e.d, sc) : e.e.k === 'cls' ? classOf(e.e.d, sc).sym : null, src: [() => val(e.e!, sc)], got: [], to: e.e.k === 'name' ? () => bindOf((e.e as { n: string }).n, sc) : undefined } })
        else if (e.as === '*') mo.stars.push(e.from!)
        else mo.exp.set(e.as, { n: e.n, from: e.from })
      } else if (e.k === 'set' && top) commonJs(e, sc)
      if (e.k === 'var' && top && e.e?.k === 'set') commonJs(e.e, sc)
    }
  }
  /** `const x = require('./x').y`: an import by another name. */
  const taking = (e: X | null): boolean => e?.k === 'load' || (e?.k === 'get' && taking(e.o))
  const spaces = new Map<Ob, Sc>()
  const stars = new Map<Sc, string[]>()
  const homes = new Map<Fn, Sc>()
  /** The scope a wrapped function is made in: the one its constant is in. */
  const homeOf = (d: Fn, sc: Sc) => homes.get(d) ?? sc

  /** `module.exports = ...`, `exports.name = ...` */
  const isExports = (e: X): boolean => (e.k === 'name' && e.n === 'exports') || (e.k === 'get' && e.n === 'exports' && e.o.k === 'name' && e.o.n === 'module')
  function commonJs(e: Extract<X, { k: 'set' }>, sc: Sc) {
    const { mo } = sc
    if (isExports(e.to)) mo.cjs = { e: e.e, sc }
    else if (e.to.k === 'get' && isExports(e.to.o)) {
      const sym = e.e.k === 'fn' ? symOf(e.e.d, sc) : null
      mo.exp.set(e.to.n, { n: e.to.n, from: null, b: { sym, src: [() => val(e.e, sc)], got: [], to: e.e.k === 'name' ? () => bindOf((e.e as { n: string }).n, sc) : undefined } })
    }
    if (e.e.k === 'set') commonJs(e.e, sc)
  }

  // ---------- modules ----------
  const byMod = new Map<Mod, Mo>()
  const names = (m: Mo): string[] => [...m.sc.vals.keys()].filter((n) => !n.startsWith('_'))
  /** A folder of Python on the way to a module. */
  const partly = (path: string, mo: Mo) => mo.d.lang === 'python' && files.some((f) => f.ir.lang === 'python' && ('/' + f.ir.path).includes('/' + path.replace(/\./g, '/') + '/'))
  function out<R>(m: Mo, n: string, own: (m: Mo, n: string) => R | null, seen = new Set<Mo>()): R | null {
    if (seen.has(m)) return null
    seen.add(m)
    const e = m.exp.get(n)
    if (e) {
      if (!e.from) return own(m, e.n || n)
      const d = find(e.from, m.d), them = d && byMod.get(d)
      return them ? out(them, e.n, own, seen) : null
    }
    if (m.d.lang === 'python') return own(m, n)
    if (n !== 'default')
      for (const s of m.stars) {
        const d = find(s, m.d), them = d && byMod.get(d), hit = them && out(them, n, own, seen)
        if (hit) return hit
      }
    return null
  }
  function valueOut(m: Mo, n: string): Bind | null {
    if (n === '*') return { sym: null, src: [() => ({ k: 'mod', m, path: '', at: m })], got: [] }
    const e = m.exp.get(n)
    if (e?.from && e.n === '*') {
      const d = find(e.from, m.d), them = d && byMod.get(d)
      return them ? valueOut(them, '*') : null
    }
    const hit = out(m, n, (x, name) => x.exp.get(n)?.b ?? x.exp.get(name)?.b ?? x.sc.vals.get(name) ?? null)
    if (hit) return hit
    if (m.cjs) {
      const c = m.cjs
      if (n === 'default') return { sym: null, src: [() => val(c.e, c.sc)], got: [], to: c.e.k === 'name' ? () => bindOf((c.e as { n: string }).n, c.sc) : undefined }
      const v = ask(() => val(c.e, c.sc)), at = v && members(v, n)[0]
      if (at) return { sym: at.sym, src: [at.v], got: [] }
    }
    return null
  }
  const typeOut = (m: Mo, n: string): TB | null =>
    out(m, n, (x, name) => {
      const e = x.exp.get(n)
      if (e?.b && n === 'default') {
        const v = held(e.b)
        if (v?.k === 'cls') return { c: v.c }
      }
      return x.sc.types.get(name) ?? null
    })
  const whole = (m: Mo): V | null => (m.cjs ? val(m.cjs.e, m.cjs.sc) : null) ?? { k: 'mod', m, path: '', at: m }

  // ---------- classes ----------
  function classOf(d: Cls, sc: Sc, sym?: RawSymbol): Cl {
    const had = sc.kids.get(d) as Cl | undefined
    if (had) return had
    const { no } = sc.mo
    const s = scope(sc, { tag: `${sc.tag}${quote(d.n || 'type')}#` })
    const c: Cl = { d, sc: s, sym: sym ?? (d.n ? symbol(`${sc.tag}${quote(d.n)}#`, d.n, d.kind, no, d.p, d.body) : null), pars: d.tps.map(() => ({})), flds: new Map(), funs: new Map(), ext: new Map(), walked: 0 }
    sc.kids.set(d, c)
    classes.push(c)
    d.tps.forEach((n, i) => s.types.set(n, { par: c.pars[i] }))
    const written = new Set(d.funs.filter((f) => !f.bare).map((f) => f.n + f.kind))
    for (const f of d.funs) {
      if (f.bare && written.has(f.n + f.kind)) {
        f.own = false
        continue
      }
      const key = f.kind === 'constructor' ? '<init>' : f.n
      const same = c.funs.get(key)
      if (same && f.bare) {
        f.own = false
        continue
      }
      if (same) same.push(f)
      else c.funs.set(key, [f])
      methodOf(c, f)
    }
    for (const f of d.flds) {
      const own = namesake(f.e, f.p)
      if (!c.flds.has(f.n)) c.flds.set(f.n, { d: f, c, sym: own ? symOf(own, s) : c.sym && f.p[0] ? symbol(`${s.tag}${quote(f.n)}.`, f.n, 'field', no, f.p, f.body) : null, by: new Set() })
    }
    return c
  }
  const meOf = (c: Cl): V => ({ k: 'inst', c, a: c.pars.map((v): V => ({ k: 'var', v })) })
  const methodOf = (c: Cl, d: Fn): Fu => closure(d, c.sc, d.still ? { k: 'cls', c } : meOf(c), c)
  const upsOf = (c: Cl): V[] => {
    if (c.ups) return c.ups
    c.ups = [] // one that names itself on the way
    const out = ask(() => c.d.supers.flatMap(({ e, args }): V[] => {
      const v = superOf(e, args, c.sc)
      return v ? (v.k === 'or' ? v.a : [v]) : []
    }))
    return (c.ups = out)
  }
  function superOf(e: X, args: T[], sc: Sc): V | null {
    const path: { n: string; p: P }[] = []
    let x: X = e
    while (x.k === 'get') {
      path.unshift({ n: x.n, p: x.p })
      x = x.o
    }
    if (x.k === 'name') {
      path.unshift({ n: x.n, p: x.p })
      return typ({ k: 'ref', path, args }, sc.up ?? sc)
    }
    if (e.k === 'at') return superOf(e.o, args, sc)
    const v = val(e, sc.up ?? sc)
    return v?.k === 'cls' ? { k: 'inst', c: v.c, a: args.map((t) => typ(t, sc)) } : v?.k === 'inst' ? v : null
  }
  const envOf = (c: Cl, a: (V | null)[]): Env => new Map(c.pars.map((v, i) => [v, a[i] ?? null]))

  /** What a class, or anything it extends, has by this name. */
  function inClass(c: Cl, a: (V | null)[], n: string, self: V, up = false): Hit | null {
    const seen = new Set<Cl>(), queue: { c: Cl; a: (V | null)[] }[] = up ? upsOf(c).flatMap((u) => (u.k === 'inst' ? [{ c: u.c, a: u.a }] : [])) : [{ c, a }]
    let later: Hit | null = null
    for (let i = 0; i < queue.length; i++) {
      const at = queue[i]
      if (seen.has(at.c)) continue
      seen.add(at.c)
      const env = envOf(at.c, at.a)
      const fs = at.c.funs.get(n)
      const f = fs?.find((x) => x.kind !== 'setter' && !!x.still === (self.k === 'cls')) ?? fs?.[0]
      if (f && (!later || f.kind === 'getter' || f.kind === 'setter')) {
        const fu = methodOf(at.c, f)
        return { sym: symOf(f, at.c.sc), v: () => (f.kind === 'getter' ? fill(result(fu), env) : (decorated(fu, { k: 'fn', f: fu, self, env }) ?? null)) }
      }
      const fd = at.c.flds.get(n)
      if (fd && !later) {
        const hit: Hit = { sym: fd.sym, fd, v: () => { const v = fill(inField(fd), env); return v?.k === 'sig' ? { ...v, fld: fd } : v } }
        // self.debug = x may be setting a property of a class above
        if (!fd.d.within) return hit
        later = hit
      }
      const x = at.c.ext.get(n)
      if (x) return { sym: x.sym, v: () => held(x) }
      for (const u of upsOf(at.c)) if (u.k === 'inst') queue.push({ c: u.c, a: u.a.map((v) => fill(v, env)) })
    }
    return later
  }
  const libUp = (c: Cl, seen = new Set<Cl>()): V | null => {
    if (seen.has(c)) return null
    seen.add(c)
    for (const u of upsOf(c)) {
      if (u.k === 'lib' || u.k === 'ext') return u
      const x = u.k === 'inst' ? libUp(u.c, seen) : null
      if (x) return x
    }
    return null
  }
  const inField = (f: Fd): V | null =>
    once(f, () => {
      const written = f.d.t ? typ(f.d.t, f.c.sc) : null
      if (written && !(written.k === 'lib' && !written.a.some(Boolean) && f.d.e)) return written
      if (f.c.d.kind === 'enum' && f.d.still) return inst(f.c, [])
      if (!f.d.e) return written
      const sc = f.d.within ? inside(methodOf(f.c, f.d.within)) : scope(f.c.sc, { self: f.d.still ? { k: 'cls', c: f.c } : meOf(f.c) })
      return val(f.d.e, sc) ?? written
    })
  /** What Python's decorators make of a function; most leave it as it was. */
  const decorated = (f: Fu, as: V = { k: 'fn', f }): V | null => {
    for (const n of f.d.notes) {
      const x = n.k === 'call' ? n.f : n, name = x.k === 'name' ? x.n : x.k === 'get' ? x.n : ''
      if (/^(property|cached_property|hybrid_property)$/.test(name)) return result(f)
    }
    return as
  }

  // ---------- objects ----------
  function objectOf(e: { ps: Prop[] }, sc: Sc): Ob {
    const had = sc.kids.get(e) as Ob | undefined
    if (had) return had
    const o: Ob = { ps: e.ps, sc, vals: new Map(), more: [], ext: new Map() }
    sc.kids.set(e, o)
    const self: V = { k: 'obj', o }
    for (const p of e.ps) {
      if (p.n == null) o.more.push(p.e)
      else if (p.n) {
        const own = namesake(p.e, p.p) ?? (p.e.k === 'fn' ? p.e.d : null)
        if (own && p.e.k === 'fn') closure(own, sc, self)
        o.vals.set(p.n, { sym: own ? symOf(own, sc) : null, src: [() => val(p.e, sc) ?? (own ? { k: 'fn', f: closure(own, sc) } : null)], got: [], p })
      }
    }
    return o
  }

  // ---------- members ----------
  /** Objects whose `...rest` is being looked into. */
  const spread = new Set<Ob>()
  function members(v: V, n: string, up = false): Hit[] {
    switch (v.k) {
      case 'or': {
        const out: Hit[] = []
        for (const x of v.a) for (const h of members(x, n)) if (!out.some((y) => y.sym && y.sym === h.sym)) out.push(h)
        return out
      }
      case 'inst': {
        const h = inClass(v.c, v.a, n, v, up)
        return h ? [h] : []
      }
      case 'cls': {
        if (n === 'prototype') return [{ sym: null, v: () => meOf(v.c) }]
        const h = inClass(v.c, [], n, v)
        return h ? [h] : []
      }
      case 'obj': {
        const b = v.o.vals.get(n) ?? v.o.ext.get(n)
        if (b) {
          const x = last(b)
          return [{ sym: x.sym, v: () => { const got = held(b); return got?.k === 'fn' && !got.self ? { ...got, self: v } : got } }]
        }
        if (spread.has(v.o)) return []
        spread.add(v.o)
        try {
          for (const m of [...v.o.more].reverse()) {
            const x = ask(() => val(m, v.o.sc)), h = x ? members(x, n) : []
            if (h.length) return h
          }
        } finally {
          spread.delete(v.o)
        }
        return []
      }
      case 'mod': {
        if (!v.m) {
          const path = `${v.path}.${n}`, d = find(path, v.at.d), m = d && byMod.get(d)
          return m || partly(path, v.at) ? [{ sym: null, v: () => ({ k: 'mod', m: m || null, path, at: v.at }) }] : []
        }
        const b = valueOut(v.m, n)
        if (b) {
          const x = last(b)
          return [{ sym: x.sym, v: () => held(b) }]
        }
        if (v.m.d.lang === 'python' && /(^|\/)__init__\.py$/.test(v.m.d.path)) {
          const d = find('.' + n, v.m.d), m = d && byMod.get(d)
          if (m) return [{ sym: null, v: () => ({ k: 'mod', m, path: n, at: m }) }]
        }
        return []
      }
      case 'fn': {
        const b = v.f.ext.get(n)
        if (b) return [{ sym: last(b).sym, v: () => held(b) }]
        if (n === 'prototype') return [{ sym: null, v: () => ({ k: 'obj', o: protoOf(v.f) }) }]
        return []
      }
      default:
        return []
    }
  }
  const protoOf = (f: Fu): Ob => (f.proto ??= { ps: [], sc: f.sc, vals: new Map(), more: [], ext: new Map() })
  const valueAt = (v: V, n: string): V | null => {
    const h = members(v, n)
    if (h.length) return either(h.map((x) => x.v()))
    if (v.k === 'cls' || v.k === 'inst') {
      const u = libUp(v.c)
      return u?.k === 'lib' ? libGet({ ...u, a: u.a.length ? u.a : [inst(v.c, [])] }, n) : null
    }
    return v.k === 'lib' ? libGet(v, n) : v.k === 'ext' ? { k: 'ext', n, from: v.from ?? v.n } : v.k === 'or' ? either(v.a.map((x) => (x.k === 'lib' ? libGet(x, n) : null))) : null
  }
  /** What going through a value gives. */
  const elem = (v: V | null, d = 0): V | null => {
    if (!v || d > 8) return null
    if (v.k === 'or') return either(v.a.map((x) => elem(x, d + 1)))
    if (v.k === 'obj' && v.o.sc.mo.d.lang === 'python') return lib('string')
    if (v.k === 'tup') return either(v.a)
    if (v.k === 'lib') return v.n === 'Map' ? ({ k: 'tup', a: [v.a[0] ?? null, v.a[1] ?? null] } as V) : /^(Array|Set|Promise|QuerySet)$/.test(v.n) ? (v.a[0] ?? null) : v.n === 'string' ? v : null
    if (v.k === 'inst') {
      const gives = (n: string) => {
        const f = inClass(v.c, v.a, n, v)?.v()
        return f?.k === 'fn' ? call(f, [], [], null, null) : null
      }
      const all = gives('__iter__')
      // an iterator goes through itself, one __next__ at a time
      if (all && !(all.k === 'inst' && all.c === v.c)) return elem(all, d + 1)
      const each = gives('__next__') ?? gives('__getitem__')
      if (all || each) return each
      if (v.c.d.kind === 'enum') return v
      const u = libUp(v.c)
      return u?.k === 'lib' ? elem(u, d + 1) : null
    }
    if (v.k === 'cls') return { k: 'inst', c: v.c, a: [] } // over an enum
    return null
  }
  const nth = (v: V, i: number): V | null => (v.k === 'tup' ? (v.a[i] ?? null) : v.k === 'or' ? either(v.a.map((x) => nth(x, i))) : elem(v))

  // ---------- types ----------
  const fill = (v: V | null, env: Env | undefined, d = 0): V | null => {
    if (!v || !env?.size || d > 6) return v
    switch (v.k) {
      case 'var':
        return env.has(v.v) ? (env.get(v.v) ?? null) : v
      case 'inst':
      case 'lib':
        return v.a.length ? { ...v, a: v.a.map((x) => fill(x, env, d + 1)) } : v
      case 'tup':
        return { ...v, a: v.a.map((x) => fill(x, env, d + 1)) }
      case 'or':
        return either(v.a.map((x) => fill(x, env, d + 1)))
      case 'sig':
        return { ...v, env: new Map([...env, ...[...v.env].map(([k, x]) => [k, fill(x, env, d + 1)] as const)]) }
      default:
        return v
    }
  }
  const inst = (c: Cl, a: (V | null)[]): V => ({ k: 'inst', c, a })
  /** The type somebody wrote; every part of it that is the repo's gets a reference. */
  function typ(t: T, sc: Sc): V | null {
    const { no } = sc.mo
    switch (t.k) {
      case 'ref': {
        const a = t.args.map((x) => typ(x, sc))
        const [head, ...rest] = t.path
        if (!head) return null
        let tb = typeOf(head.n, sc), at = 0
        for (let i = 0; i < 12 && tb?.to; i++) tb = tb.to()
        const b = bindOf(head.n, sc)
        if (!tb && b) {
          // by way of a module, a namespace, or (Python) an ordinary name
          let v = held(b)
          if (!rest.length) emit(last(b).sym, no, head.p)
          for (; v && at < rest.length; at++) {
            if (v.k === 'mod' && v.m) {
              let x: TB | null = typeOut(v.m, rest[at].n)
              for (let i = 0; i < 12 && x?.to; i++) x = x.to()
              if (x) {
                tb = x
                at++
                break
              }
            }
            const space: Sc | undefined = v.k === 'obj' ? spaces.get(v.o) : undefined
            if (space?.types.has(rest[at].n)) {
              tb = space.types.get(rest[at].n)!
              at++
              break
            }
            const h: Hit[] = members(v, rest[at].n)
            emit(h[0]?.sym, no, rest[at].p)
            v = h[0]?.v() ?? null
          }
          if (!tb && v) {
            if (v.k === 'cls') return inst(v.c, a)
            if (sc.mo.d.lang === 'python' && v.k !== 'ext') return v.k === 'mod' || v.k === 'fn' ? null : v
          }
          if (!tb && b.lib) noteLib(b.lib, no, head.p[0])
        }
        const p = (rest[at - 1] ?? head).p
        if (tb?.par) return { k: 'var', v: tb.par }
        if (tb?.c) {
          emit(tb.c.sym, no, p)
          return inst(tb.c, a)
        }
        if (tb?.al) {
          const al = tb.al
          emit(al.sym, no, p)
          // SessionDep = Annotated[Session, Depends(get_db)]: asking for one calls the other
          if (al.d.t.k === 'with' && mode === 'write')
            for (const x of al.d.t.es) {
              const got = x.k === 'call' && x.args[0] ? ask(() => val(x.args[0], al.sc)) : null
              if (got?.k === 'fn') emit(symOf(got.f.d, got.f.sc), no, p)
            }
          return fill(once(al, () => (al.d.t.k === 'shape' ? inst(classOf(al.d.t.d, al.sc, al.sym), []) : typ(al.d.t, al.sc))), new Map(al.pars.map((v, i) => [v, a[i] ?? null])))
        }
        return utility(t.path.at(-1)!.n, a, sc)
      }
      case 'tup':
        return { k: 'tup', a: t.of.map((x) => typ(x, sc)) }
      case 'or':
        return either(t.of.map((x) => typ(x, sc)))
      case 'shape': {
        const c = classOf(t.d, sc)
        if (mode !== 'ask') walkClass(c)
        return inst(c, [])
      }
      case 'fn': {
        if (mode === 'write') {
          t.ps.forEach((p) => p.t && typ(p.t, sc))
          if (t.ret) typ(t.ret, sc)
        }
        return { k: 'sig', t, sc: sigScope(t, sc), env: new Map() }
      }
      case 'typeof': {
        const v = val(t.e, sc)
        return v
      }
      case 'at': {
        const o = typ(t.o, sc)
        return !o ? null : t.n == null ? elem(o) : valueAt(o, t.n)
      }
      case 'lit':
        return t.n ? lib(t.n) : null
      case 'with':
        if (mode !== 'ask') see(t.es, sc)
        return typ(t.t, sc)
    }
  }
  const sigScope = (t: Extract<T, { k: 'fn' }>, sc: Sc): Sc => {
    if (!t.tps.length) return sc
    const had = sc.kids.get(t) as Sc | undefined
    if (had) return had
    const s = scope(sc)
    for (const n of t.tps) s.types.set(n, { par: {} })
    sc.kids.set(t, s)
    return s
  }
  function utility(n: string, a: (V | null)[], sc: Sc): V | null {
    if (/^(Partial|Required|Readonly|NonNullable|Pick|Omit|Extract|Exclude|DeepPartial|PropsWithChildren|PropsWithRef|Optional|Annotated|ClassVar|Final|InitVar|Mutable|Simplify|Prettify|NoInfer|Required|NotRequired|ReadOnly|WithRequired|Mapped|Expand)$/.test(n)) return a[0] ?? null
    if (n === 'Union') return either(a)
    if (n === 'Self') {
      const me = selfOf(sc)
      return me?.k === 'cls' ? inst(me.c, []) : me
    }
    if (n === 'ReturnType') return a[0] ? call(a[0], [], [], null, null) : null
    if (n === 'InstanceType') return a[0]?.k === 'cls' ? inst(a[0].c, []) : null
    if (n === 'Awaited') return unwrapped(a[0] ?? null)
    if ((n === 'Type' || n === 'type') && a[0]?.k === 'inst') return { k: 'cls', c: a[0].c }
    if (/^(ComponentProps|ComponentPropsWithoutRef|ComponentPropsWithRef)$/.test(n)) return a[0]?.k === 'fn' ? passed(a[0].f, 0) : null
    if (/^(tuple|Tuple)$/.test(n)) return { k: 'tup', a }
    if (/^(Coroutine|AsyncGenerator|Generator)$/.test(n) && a.length === 3) return n === 'Coroutine' ? lib('Promise', a[2]) : lib('Array', a[0])
    return lib(NORM[n] ?? n, ...a)
  }

  // ---------- functions ----------
  /** What a function gives back. */
  function result(f: Fu): V | null {
    return once(f.ret, () => {
      const { d } = f, s = inside(f), py = s.mo.d.lang === 'python'
      const as = (v: V | null) => (d.async && (py || !d.ret) && !(v?.k === 'lib' && v.n === 'Promise') ? (d.gen ? v : lib('Promise', v)) : v)
      if (d.ret) {
        const t = typ(d.ret, s)
        if (t) return as(t)
      }
      if (d.gives) return as(val(d.gives, s))
      const got: V[] = []
      returned(d.code, s, got, !!d.gen)
      const v = either(got)
      return as(d.gen ? lib('Array', v) : v)
    })
  }
  function returned(es: X[], sc: Sc, got: V[], give: boolean) {
    for (const e of es) {
      if (got.length >= MANY) return
      if (e.k === 'ret' && !!e.give === give && e.e) add(got, val(e.e, sc))
      else if (e.k === 'block') returned(e.es, kid(sc, e), got, give)
      else if (e.k === 'all') returned(e.es, sc, got, give)
      else if (give && e.k === 'var' && e.e?.k === 'ret') returned([e.e], sc, got, give)
    }
  }
  /** What type parameters stand for, from what is passed. */
  function solve(ps: Param[], sc: Sc, args: (V | null)[], env: Env, own: (v: object) => boolean): Env {
    const out = new Map(env)
    const match = (want: V | null, got: V | null, d = 0): void => {
      if (!want || !got || d > 5) return
      if (want.k === 'var') {
        if (own(want.v) && !out.get(want.v)) out.set(want.v, got)
      } else if (want.k === 'or') want.a.forEach((w) => match(w, got, d + 1))
      else if (want.k === 'sig') {
        const r = want.t.ret ? ask(() => typ(want.t.ret!, want.sc)) : null
        if (r && (got.k === 'fn' || got.k === 'sig' || got.k === 'cls')) match(r, call(got, [], [], null, null), d + 1)
      } else if (want.k === 'cls' && got.k === 'cls') return
      else if (want.k === 'lib' && got.k === 'tup' && want.n === 'Array') match(want.a[0] ?? null, elem(got), d + 1)
      else if ((want.k === 'lib' && got.k === 'lib' && want.n === got.n) || (want.k === 'inst' && got.k === 'inst' && want.c === got.c)) want.a.forEach((w, i) => match(w, (got as { a: (V | null)[] }).a[i] ?? null, d + 1))
    }
    ps.forEach((p, i) => p.t && args[i] && match(ask(() => typ(p.t!, sc)), args[i]))
    return out
  }
  /** An interface that can be called, as the function type it is. */
  const asSig = (v: V): V => {
    const t = v.k === 'inst' ? v.c.d.calls?.[0] : undefined
    return t?.k === 'fn' && v.k === 'inst' ? { k: 'sig', t, sc: sigScope(t, v.c.sc), env: envOf(v.c, v.a) } : v
  }
  const wantOf = (v0: V | null): Want => wantFor(v0 && asSig(v0))
  const wantFor = (v: V | null): Want => (v?.k === 'sig' ? { v, ps: v.t.ps.map((p) => (p.t ? fill(ask(() => typ(p.t!, v.sc)), v.env) : null)) } : v?.k === 'fn' ? { v, ps: v.f.d.ps.map((_, i) => ask(() => passed(v.f, i))) } : v?.k === 'or' ? (v.a.map(wantOf).find((w) => w.ps) ?? { v }) : { v })

  /** A function of the repo that ends up in a place made for one: a call there leads to it. */
  function tie(want: V | null, got: V | null, d = 0): void {
    if (mode !== 'learn' || !want || !got || d > 3) return
    if (want.k === 'or') return want.a.forEach((w) => tie(w, got, d))
    if (got.k === 'or') return got.a.forEach((g) => tie(want, g, d))
    if (want.k === 'sig' && want.fld && got.k === 'fn') {
      const s = symOf(got.f.d, got.f.sc)
      if (s) want.fld.by.add(s)
      return
    }
    if (want.k === 'inst' && got.k === 'obj' && want.c.d.kind === 'interface')
      for (const [n, b] of got.o.vals) {
        const h = inClass(want.c, want.a, n, want)
        if (!h) continue
        const v = held(b)
        if (h.fd) {
          const t = h.v()
          tie(t, v, d + 1)
        } else if (v?.k === 'fn' && h.sym) carries(symOf(v.f.d, v.f.sc), h.sym)
      }
  }
  const carries = (s: RawSymbol | null, base: RawSymbol) => {
    if (s && s !== base && !s.impl?.includes(base.id)) (s.impl ??= []).push(base.id)
  }

  /** Calls a value: what it gives, with what is passed noted for later. `at` is where a reference would go. */
  function call(v: V, args: (V | null)[], ts: T[], names: (string | null)[] | null, at: { sc: Sc; e: Extract<X, { k: 'call' }> } | null): V | null {
    if (depth > 90) return null
    depth++
    try {
      switch (v.k) {
        case 'or':
          return either(v.a.map((x) => call(x, args, ts, names, at)))
        case 'fn': {
          const { f } = v, s = inside(f), skip = f.d.self && v.self && !(v.self.k === 'cls' && !f.d.still) ? 1 : 0
          const by: (V | null)[] = []
          args.forEach((a, i) => {
            const n = names?.[i]
            const to = n ? f.d.ps.findIndex((p) => p.pat.k === 'id' && p.pat.n === n) : Math.min(i + skip, f.d.ps.length - 1)
            if (to < 0 || !f.d.ps[to]) return
            by[to] ??= a
            if (mode === 'learn' && a && !f.d.ps[to].t) add((f.got[to] ??= []), a)
          })
          const r = result(f)
          if (!f.d.tps.length && !v.env?.size) return r
          const pars = new Set(f.d.tps.map((n) => s.types.get(n)?.par))
          let env: Env = new Map(v.env ?? [])
          if (ts.length && at) f.d.tps.forEach((n, i) => ts[i] && env.set(s.types.get(n)!.par!, ask(() => typ(ts[i], at.sc))))
          if (pars.size) env = solve(f.d.ps, s, by, env, (x) => pars.has(x))
          return fill(r, env)
        }
        case 'sig': {
          if (!v.t.ret) return null
          const pars = new Set(v.t.tps.map((n) => v.sc.types.get(n)?.par))
          const env = pars.size ? solve(v.t.ps, v.sc, args, v.env, (x) => pars.has(x)) : v.env
          return fill(ask(() => typ(v.t.ret!, v.sc)), env)
        }
        case 'cls': {
          const made = inst(v.c, ts.length && at ? ts.map((t) => ask(() => typ(t, at.sc))) : [])
          const init = inClass(v.c, [], '<init>', made)?.v()
          if (init?.k === 'fn') {
            const { f } = init
            call(init, args, [], names, null)
            if (!ts.length && v.c.pars.length) return inst(v.c, v.c.pars.map((p) => solve(f.d.ps, inside(f), f.d.self ? [null, ...args] : args, new Map(), (x) => x === p).get(p) ?? null))
          }
          return made
        }
        case 'inst': {
          const h = inClass(v.c, v.a, '__call__', v)?.v()
          const as = asSig(v)
          return h?.k === 'fn' ? call(h, args, ts, names, at) : as !== v ? call(as, args, ts, names, at) : null
        }
        case 'ext':
          return extCall(v, args, at ? ts.map((t) => ask(() => typ(t, at.sc))) : [], at?.e ?? v, { ...tools, names: names ?? [], text: (e) => (at ? text(e, at.sc) : null) })
        case 'lib':
          return libCall(v, '', args, tools)
        default:
          return null
      }
    } finally {
      depth--
    }
  }
  const tools = { call: (v: V, ...a: (V | null)[]) => call(v, a, [], null, null), elem, either, at: valueAt }

  // ---------- code ----------
  const see = (es: X[], sc: Sc) => {
    for (const e of es) val(e, sc)
  }
  function val(e: X, sc: Sc, want: Want = {}): V | null {
    const { mo } = sc, { no } = mo
    switch (e.k) {
      case 'lit':
        return e.n ? lib(e.n) : null
      case 'name': {
        const b = bindOf(e.n, sc)
        if (!b) return e.n === 'exports' && mo.d.lang === 'ts' ? { k: 'mod', m: mo, path: '', at: mo } : { k: 'ext', n: e.n, from: null }
        const x = last(b)
        emit(x.sym, no, e.p)
        const v = held(b)
        if (x.lib && (!v || v.k === 'ext')) noteLib(x.lib, no, e.p[0])
        return v
      }
      case 'this':
        return selfOf(sc)
      case 'super': {
        const me = selfOf(sc)
        return me?.k === 'inst' || me?.k === 'cls' ? me : null
      }
      case 'get': {
        const o = val(e.o, sc)
        if (!o) return null
        const hits = members(o, e.n, e.o.k === 'super')
        for (const h of hits) emit(h.sym, no, e.p)
        return hits.length ? either(hits.map((h) => h.v())) : valueAt(o, e.n)
      }
      case 'at': {
        const o = val(e.o, sc)
        val(e.i, sc)
        if (!o) return null
        if (e.i.k === 'lit' && e.i.v != null) {
          const v = valueAt(o, e.i.v)
          if (v) return v
        }
        if (o.k === 'lib' && o.n === 'Map') return o.a[1] ?? null
        if (o.k === 'cls') return o // Generic[T]
        // one of a table of functions: any of them
        if (o.k === 'obj') return either([...o.o.vals.values()].slice(0, 8).map(held))
        if (o.k === 'inst') {
          const g = inClass(o.c, o.a, '__getitem__', o)
          if (g) emit(g.sym, no, [0, 0, 0])
        }
        return elem(o)
      }
      case 'call':
        return called(e, sc, want)
      case 'fn': {
        const f = closure(e.d, sc)
        if (want.ps && !f.hint) {
          f.hint = want.ps
          for (const b of f.params) b.memo = undefined
        }
        if (mode !== 'ask') walkFn(f)
        return { k: 'fn', f }
      }
      case 'cls': {
        const c = classOf(e.d, sc)
        if (mode !== 'ask') walkClass(c)
        return { k: 'cls', c }
      }
      case 'alias':
        if (mode === 'write') {
          const tb = sc.types.get(e.n)
          if (tb?.al) {
            if (e.t.k === 'shape') walkClass(classOf(e.t.d, tb.al.sc, tb.al.sym))
            else typ(e.t, tb.al.sc)
          }
        }
        return null
      case 'space':
        see(e.code, sc.kids.get(e) as Sc)
        return null
      case 'obj': {
        const o = objectOf(e, sc)
        if (mode !== 'ask')
          for (const p of e.ps) {
            const w = p.n && want.v ? members(want.v, p.n)[0]?.v() : null
            if (p.n && p.e.k === 'name' && p.p[1] === p.e.p[1]) val(p.e, sc)
            else val(p.e, sc, wantOf(w ?? null))
          }
        const v: V = { k: 'obj', o }
        tie(want.v ?? null, v)
        return v
      }
      case 'arr': {
        const w = want.v ? wantOf(want.v.k === 'tup' ? null : elem(want.v)) : {}
        const vs = e.es.map((x, i) => val(x, sc, want.v?.k === 'tup' ? wantOf(want.v.a[i] ?? null) : w))
        return e.tup ? { k: 'tup', a: vs } : vs.length > 1 && vs.length < 6 && !e.es.some((x) => x.k === 'elem') && new Set(vs.map((v) => v && keyOf(v))).size > 1 ? { k: 'tup', a: vs } : lib('Array', either(vs))
      }
      case 'as': {
        const t = typ(e.t, sc)
        const v = val(e.e, sc, wantOf(t))
        return t && !(t.k === 'lib' && (t.n === 'const' || !t.a.length)) ? t : (v ?? t)
      }
      case 'wait':
        return unwrapped(val(e.e, sc, want))
      case 'elem':
        return elem(unwrapped(val(e.e, sc)))
      case 'enter': {
        const v = val(e.e, sc)
        if (v?.k === 'inst') {
          const h = inClass(v.c, v.a, '__enter__', v) ?? inClass(v.c, v.a, '__aenter__', v), f = h?.v()
          return f?.k === 'fn' ? (unwrapped(call(f, [], [], null, null)) ?? v) : v
        }
        return v?.k === 'lib' && v.n === 'Array' ? (v.a[0] ?? null) : v
      }
      case 'all': {
        const got = new Map<X, V | null>()
        for (const x of e.es) got.set(x, mode === 'ask' && !e.out.includes(x) && x.k !== 'set' ? null : val(x, sc, e.out.includes(x) ? want : {}))
        return e.out.length ? either(e.out.map((x) => (got.has(x) ? got.get(x)! : ask(() => val(x, sc, want))))) : null
      }
      case 'block': {
        const s = kid(sc, e)
        if (mode !== 'ask') see(e.es, s)
        return e.out ? (mode === 'ask' || !e.es.includes(e.out) ? val(e.out, s, want) : ask(() => val(e.out!, s, want))) : null
      }
      case 'var': {
        if (mode === 'ask') return null
        const t = e.t ? typ(e.t, sc) : null
        const v = e.e ? val(e.e, sc, wantOf(t)) : null
        if (t && v) tie(t, v)
        if (e.pat.k === 'id' && e.e?.k === 'lit' && e.e.v) {
          const b = bindOf(e.pat.n, sc)
          if (b) b.str = e.e.v
        }
        taken(e.pat, t ?? v, sc)
        return null
      }
      case 'set': {
        const v = val(e.e, sc, mode === 'ask' ? {} : wantOf(ask(() => val(e.to, sc))))
        if (mode === 'ask') return v
        if (e.to.k === 'name') {
          val(e.to, sc)
          const b = bindOf(e.to.n, sc)
          if (b && mode === 'learn' && v) add(last(b).got, v)
        } else if (e.to.k === 'get') {
          const o = val(e.to.o, sc)
          const hits = o ? members(o, e.to.n) : []
          for (const h of hits) emit(h.sym, no, e.to.p)
          if (o?.k === 'inst') {
            const set = o.c.funs.get(e.to.n)?.find((x) => x.kind === 'setter')
            if (set) emit(symOf(set, o.c.sc), no, e.to.p)
          }
          if (!hits.length && o && mode === 'learn') {
            const own = namesake(e.e, e.to.p) ?? (e.e.k === 'fn' ? e.e.d : null), x = o.k === 'obj' ? o.o : o.k === 'fn' ? o.f : o.k === 'cls' || o.k === 'inst' ? o.c : null
            if (x && !(x as Ob).vals?.has(e.to.n)) {
              if (own && e.e.k === 'fn') closure(own, sc).self ??= o
              x.ext.set(e.to.n, { sym: own ? symOf(own, sc) : null, src: [() => val(e.e, sc)], got: [] })
            }
          }
        } else val(e.to, sc)
        return v
      }
      case 'ret': {
        if (!e.e) return null
        const f = sc.fn, t = mode !== 'ask' && f?.d.ret && !e.give ? ask(() => typ(f.d.ret!, inside(f))) : null
        const v = val(e.e, sc, wantOf(f?.d.async ? unwrapped(t) : t))
        return e.give ? null : v
      }
      case 'type':
        typ(e.t, sc)
        return null
      case 'jsx': {
        const c = e.f ? val(e.f, sc) : null
        if (mode === 'ask') return null
        const f = c?.k === 'fn' ? c.f : c?.k === 'cls' ? null : null
        const props = f && f.d.ps.length ? ask(() => (f.d.ps[0].t ? passed(f, 0) : null)) : null
        for (const p of e.ps) {
          const w = p.n && props ? (members(props, p.n)[0]?.v() ?? null) : null
          const v = val(p.e, sc, p.n ? wantOf(w) : { v: props })
          if (w) tie(w, v)
        }
        if (f && f.d.ps.length && !f.d.ps[0].t && mode === 'learn') add((f.got[0] ??= []), { k: 'obj', o: objectOf(e, sc) })
        see(e.kids, sc)
        if (c && !sc.fn && mode === 'write') began(c, 'start', 'Startup')
        return null
      }
      case 'load': {
        const d = find(e.from, mo.d), m = d && byMod.get(d)
        const v = m && ask(() => whole(m))
        return v ? (e.late ? lib('Promise', { k: 'mod', m, path: '', at: m }) : v) : { k: 'ext', n: e.from.split('/').at(-1)!, from: e.from }
      }
      case 'imp':
        if (mode === 'write' && !e.all) {
          const b = sc.vals.get(e.as)
          const s = b && last(b).sym
          if (s) emit(s, no, e.p)
          else {
            let tb: TB | null | undefined = sc.types.get(e.as)
            for (let i = 0; i < 12 && tb?.to; i++) tb = tb.to()
            emit(tb?.c?.sym ?? tb?.al?.sym, no, e.p)
          }
        }
        return null
      case 'exp':
        if (mode === 'write' && e.p[0]) {
          const b = valueOut(mo, e.as)
          if (b) emit(last(b).sym, no, e.p)
        }
        return null
    }
  }
  /** `const { save } = useStore()`: taking it out is a use of it. */
  function taken(p: Pat, v: V | null, sc: Sc) {
    if (p.k === 'obj')
      for (const x of p.ps) {
        const h = v ? members(v, x.n) : []
        for (const y of h) emit(y.sym, sc.mo.no, x.p)
        if (x.v.k !== 'id') taken(x.v, v && valueAt(v, x.n), sc)
      }
    else if (p.k === 'arr') p.es.forEach((x, i) => x && x.k !== 'id' && taken(x, v && nth(v, i), sc))
    else if (p.k === 'or') {
      val(p.e, sc)
      taken(p.v, v, sc)
    } else if (p.k === 'ex') val(p.e, sc)
  }

  const COMMON = new Set('save find delete update create build send close start stop open read write next size length name value code text status message data json body path error warn info debug trace parse format apply accept test then print equals toString isEmpty contains matches header headers method authenticate authorize filter execute submit await get set list add remove clear flush commit rollback push pop map forEach reduce sort join split replace trim call bind emit on off once dispatch render focus blur click select reset init run exec load fetch request response connect disconnect destroy dispose keys values items copy append extend insert index count encode decode strip lower upper startswith endswith setup teardown'.split(' '))

  const RUNS = new Set(['function', 'method', 'getter', 'setter', 'constructor', 'class', 'enum'])
  /** Python's dictionary, as the map it is. */
  const asMap = (v: V | null): V | null => (v?.k === 'obj' && v.o.sc.mo.d.lang === 'python' ? lib('Map', lib('string'), either([...v.o.vals.values()].slice(0, 6).map(held))) : v)
  function called(e: Extract<X, { k: 'call' }>, sc: Sc, want: Want): V | null {
    const { no } = sc.mo, { f } = e
    if (mode === 'write') stats.calls++
    let fv: V | null = null, o: V | null = null, p: P | null = null, sym = false, hits: Hit[] = []
    if (f.k === 'get') {
      o = val(f.o, sc)
      p = f.p
      hits = o ? members(o, f.n, f.o.k === 'super') : []
      if (!hits.length) o = asMap(o)
      for (const h of hits) emit(h.sym, no, f.p)
      sym = hits.some((h) => h.sym && RUNS.has(h.sym.kind!))
      fv = hits.length ? either(hits.map((h) => h.v())) : null
      if (!hits.length && o && /^(call|apply|bind)$/.test(f.n) && (o.k === 'fn' || o.k === 'sig')) {
        const args = e.args.map((a) => val(a, sc))
        return f.n === 'bind' ? o : call(o, f.n === 'call' ? args.slice(1) : [], [], null, null)
      }
    } else if (f.k === 'super') {
      // super(...)
      const me = selfOf(sc), c = me?.k === 'inst' ? me.c : null
      if (sc.mo.d.lang === 'python') return val(f, sc)
      const h = c && inClass(c, [], '<init>', me!, true)
      emit(h?.sym, no, f.p)
      fv = h?.v() ?? null
      p = f.p
    } else if (f.k === 'name') {
      const b = bindOf(f.n, sc)
      p = f.p
      fv = val(f, sc)
      sym = !!b && RUNS.has(last(b).sym?.kind ?? '')
    } else fv = val(f, sc)

    // a class: its constructor is what runs
    if (fv?.k === 'cls' && p) {
      const init = inClass(fv.c, [], '<init>', fv)
      if (init?.sym && mode === 'write') {
        const refs = fv.c.sym?.refs, x = refs?.at(-1)
        if (x && x.file === no && x.line === p[0] && x.col === p[1]) refs!.pop()
        emit(init.sym, no, p)
      }
    }
    // what is called through a name or a field that holds it
    if (p && fv && f.k !== 'super') {
      for (const x of fv.k === 'or' ? fv.a : [fv]) {
        if (x.k === 'fn' && !sym) emit(symOf(x.f.d, x.f.sc), no, p)
        else if (x.k === 'sig' && x.fld && x.fld.by.size <= 3) for (const s of x.fld.by) emit(s, no, p)
        else if (x.k === 'inst') emit(inClass(x.c, x.a, '__call__', x)?.sym, no, p)
      }
      if (mode === 'write' && (sym || fv.k === 'fn' || fv.k === 'cls')) stats.linked++
    }

    const isLib = !hits.length && !!o && (o.k === 'lib' || o.k === 'tup')
    const wants = argWants(fv, e, sc, isLib ? o : null, f.k === 'get' ? f.n : '', want)
    const args = e.args.map((a, i) => {
      const v = val(a, sc, wants[i] ?? {})
      if (wants[i]?.v) tie(wants[i].v!, v)
      return v
    })
    if (mode === 'write') wired(e, o, fv, args, sc)

    if (e.make && fv?.k === 'fn') return { k: 'obj', o: protoOf(fv.f) }
    if (fv && !(fv.k === 'ext' && isLib)) {
      const r = call(fv, args, e.ts, e.names ?? null, { sc, e })
      if (r || fv.k !== 'ext') return r
    }
    if (f.k === 'get' && o) {
      if (isLib) return o.k === 'lib' ? libCall(o, f.n, args, tools) : libCall(lib('Array', elem(o)) as V & { k: 'lib' }, f.n, args, tools)
      if (o.k === 'ext') return extCall({ k: 'ext', n: f.n, from: o.from ?? o.n }, args, e.ts.map((t) => ask(() => typ(t, sc))), e, { ...tools, names: e.names ?? [], text: (x) => text(x, sc) })
      const u = o.k === 'inst' || o.k === 'cls' ? libUp(o.c) : null
      if (u && (o.k === 'inst' || o.k === 'cls')) return u.k === 'lib' ? libCall({ ...u, a: u.a.length ? u.a : [inst(o.c, [])] }, f.n, args, tools) : null
      if (o.k === 'or') return either(o.a.map((x) => (x.k === 'lib' ? libCall(x, f.n, args, tools) : null)))
      return null
    }
    // on something unknown: only when there is just one method it can be
    if (f.k === 'get' && !o && p && !/\.[mc]?tsx?$/.test(sc.mo.d.path) && f.n.length > 5 && !COMMON.has(f.n)) {
      const only = byName.get(`${sc.mo.d.lang} ${f.n}`)
      if (only?.size === 1) {
        if (mode === 'write') stats.guessed++
        emit([...only][0], no, p)
      }
    }
    return null
  }
  /** What each argument is expected to be. */
  function argWants(fv: V | null, e: Extract<X, { k: 'call' }>, sc: Sc, o: V | null, n: string, want: Want): Want[] {
    if (!e.args.some((a) => a.k !== 'lit' && a.k !== 'name')  && mode !== 'learn') return []
    if (o) return hintsOf(o.k === 'tup' ? (lib('Array', elem(o)) as V) : o, n, () => ask(() => (e.args[1] ? val(e.args[1], sc) : null)), tools)
    const v = fv?.k === 'or' ? (fv.a.find((x) => x.k === 'fn' || x.k === 'sig') ?? null) : fv
    if (v?.k === 'fn' || (v?.k === 'cls' && inClass(v.c, [], '<init>', v))) {
      const x = v.k === 'fn' ? v : (inClass(v.c, [], '<init>', v)!.v() as Extract<V, { k: 'fn' }>)
      const s = inside(x.f), skip = x.f.d.self && x.self && !(x.self.k === 'cls' && v.k === 'fn' && !x.f.d.still) ? 1 : 0
      let env = x.env
      const pars = new Set(x.f.d.tps.map((t) => s.types.get(t)?.par))
      if (x.f.d.tps.length) env = solve(x.f.d.ps, s, e.args.map((a) => (a.k === 'fn' ? null : ask(() => val(a, sc)))), new Map(e.ts.length ? x.f.d.tps.flatMap((t, i) => (e.ts[i] ? [[s.types.get(t)!.par!, ask(() => typ(e.ts[i], sc))] as const] : [])) : (x.env ?? [])), (y) => pars.has(y))
      return e.args.map((_, i) => {
        const name = e.names?.[i]
        const to = name ? x.f.d.ps.findIndex((q) => q.pat.k === 'id' && q.pat.n === name) : i + skip
        const q = x.f.d.ps[to] ?? (x.f.d.ps.at(-1)?.rest ? x.f.d.ps.at(-1) : undefined)
        if (!q) return {}
        if (q.t) {
          const t = ask(() => typ(q.t!, s))
          return wantOf(fill(q.rest ? elem(t) : t, env))
        }
        // called inside with these
        return {}
      })
    }
    if (v?.k === 'sig') return e.args.map((_, i) => { const q = v.t.ps[i] ?? (v.t.ps.at(-1)?.rest ? v.t.ps.at(-1) : undefined); return q?.t ? wantOf(fill(ask(() => typ(q.t!, v.sc)), v.env)) : {} })
    if (v?.k === 'ext' || v?.k === 'lib') return hintsOf(v, n, () => ask(() => (e.args[1] ? val(e.args[1], sc) : null)), tools, e.ts.map((t) => ask(() => typ(t, sc))), want, () => (e.args[0] ? ask(() => val(e.args[0], sc)) : null))
    return []
  }

  // ---------- what sets a function off ----------
  type Kind = 'http' | 'job' | 'event' | 'start'
  const begins = new Map<RawSymbol, { kind: Kind; label: string; on?: object }>()
  const mounts = new Map<object, { path: string; on?: object }>()
  const idOf = (v: V | null): object | undefined => (v?.k === 'lib' ? v.id : v?.k === 'or' ? v.a.map(idOf).find(Boolean) : undefined)
  function began(v: V | null, kind: Kind, label: string, on?: object) {
    if (v?.k === 'or') return v.a.forEach((x) => began(x, kind, label, on))
    const s = v?.k === 'fn' ? symOf(v.f.d, v.f.sc) : null
    if (s && !begins.has(s)) begins.set(s, { kind, label, on })
  }
  const VERB = /^(get|post|put|patch|delete|del|all|options|head)$/
  /** The words an expression stands for: a string, a constant that is one, or a setting of a class or an object. */
  function text(e: X | null | undefined, sc: Sc, d = 0): string | null {
    if (!e || d > 4) return null
    if (e.k === 'lit') return e.v ?? null
    if (e.k === 'name') {
      const b = bindOf(e.n, sc)
      return b ? (last(b).str ?? null) : null
    }
    if (e.k !== 'get') return null
    const o = ask(() => val(e.o, sc))
    if (o?.k === 'obj') return text(o.o.ps.find((p) => p.n === e.n)?.e, o.o.sc, d + 1)
    const f = o?.k === 'inst' || o?.k === 'cls' ? members(o, e.n)[0]?.fd : null
    return f ? text(f.d.e, f.c.sc, d + 1) : null
  }
  const named = (e: Extract<X, { k: 'call' }>, n: string): X | undefined => { const i = e.names?.indexOf(n) ?? -1; return i >= 0 ? e.args[i] : undefined }
  /** Routes and routers put together by hand: app.get('/x', handler), app.use('/api', router), path('x', view). */
  function wired(e: Extract<X, { k: 'call' }>, o: V | null, fv: V | null, args: (V | null)[], sc: Sc) {
    const n = e.f.k === 'get' ? e.f.n : e.f.k === 'name' ? e.f.n : ''
    const first = text(e.args[0], sc)
    if (e.f.k === 'get' && (fv?.k ?? 'ext') === 'ext') {
      const chained = e.f.o.k === 'call' && e.f.o.f.k === 'get' && e.f.o.f.n === 'route' ? text(e.f.o.args[0], sc) : null
      const path = chained ?? first
      if (VERB.test(n) && path != null && /^[/*]/.test(path)) for (const a of args.slice(chained ? 0 : 1).slice(-1)) began(a, 'http', `${n === 'del' ? 'DELETE' : n === 'all' ? 'ANY' : n.toUpperCase()} ${path}`, idOf(o))
      if (/^(use|route|register|mount|include_router|register_blueprint)$/.test(n)) {
        const at = text(named(e, 'prefix'), sc) ?? text(named(e, 'url_prefix'), sc) ?? first ?? ''
        args.forEach((a) => { const id = idOf(a); if (id && id !== idOf(o)) mounts.set(id, { path: at, on: idOf(o) }) })
      }
    }
    if (sc.mo.d.lang === 'python' && /^(path|re_path|url)$/.test(n) && first != null) {
      const at = '/' + first.replace(/^\^|\$$/g, '')
      const view = e.args[1], v = args[1]
      if (view?.k === 'call' && view.f.k === 'name' && view.f.n === 'include') {
        const to = text(view.args[0], sc), d = to ? find(to, sc.mo.d) : null
        if (d) mounts.set(byMod.get(d)!, { path: at, on: sc.mo })
      } else if (v?.k === 'fn') began(v, 'http', `ANY ${at}`, sc.mo)
      else if (view?.k === 'call' && view.f.k === 'get' && view.f.n === 'as_view') {
        const c = ask(() => val((view.f as { o: X }).o, sc))
        if (c?.k === 'cls') for (const m of ['get', 'post', 'put', 'patch', 'delete']) { const h = c.c.funs.get(m)?.[0]; if (h) began({ k: 'fn', f: methodOf(c.c, h) }, 'http', `${m.toUpperCase()} ${at}`, sc.mo) }
      }
    }
    if (!sc.fn && fv?.k === 'fn' && (e.main || /^(main|bootstrap|start|run|cli|app|init|serve|server)$/i.test(fv.f.d.n))) began(fv, 'start', 'main')
    if (/^(cron|schedule|setInterval)$/.test(n) || (n === 'schedule' && first)) args.forEach((a) => began(a, 'job', 'Scheduled'))
  }
  /** What the decorators of a function say. */
  function marked(f: Fu, sc: Sc) {
    const v: V = { k: 'fn', f }
    if (f.d.route) began(v, 'http', `${f.d.route.verb} ${f.d.route.path}`, idOf(f.d.route.on ? ask(() => val(f.d.route!.on!, f.sc)) : null))
    for (const x of f.d.notes) {
      const c = x.k === 'call' ? x : null, y = c ? c.f : x, n = y.k === 'name' || y.k === 'get' ? y.n : ''
      const on = y.k === 'get' ? idOf(ask(() => val(y.o, sc))) : undefined
      const path = text(c?.args[0], sc) ?? text(c ? named(c, 'path') : undefined, sc)
      if (sc.mo.d.lang === 'python') {
        if (y.k === 'get' && c && path != null && (VERB.test(n) || /^(route|api_route|websocket)$/.test(n))) {
          const ms = named(c, 'methods')
          const verb = VERB.test(n) ? n.toUpperCase() : ms?.k === 'arr' ? (text(ms.es[0], sc) ?? 'GET') : n === 'websocket' ? 'WS' : 'GET'
          began(v, 'http', `${verb} ${path || '/'}`, on)
        } else if (/^(shared_task|periodic_task|scheduled_job|cron|repeat_every)$/.test(n) || (n === 'task' && y.k === 'get')) began(v, 'job', 'Scheduled')
        else if (/^(receiver|listens_for|event|on_event|event_handler|exception_handler|errorhandler|before_request|after_request|middleware|subscribe|consumer)$/.test(n)) began(v, 'event', n)
        else if (/^(command|callback)$/.test(n)) began(v, 'start', 'command')
      } else if (f.cls && c && y.k === 'name') {
        if (/^(Get|Post|Put|Patch|Delete|All)$/.test(n)) {
          const at = f.cls.d.notes.flatMap((z) => (z.k === 'call' && z.f.k === 'name' && z.f.n === 'Controller' ? [text(z.args[0], sc) ?? ''] : []))[0]
          if (at != null) began(v, 'http', `${n === 'All' ? 'ANY' : n.toUpperCase()} /${at}/${path ?? ''}`)
        } else if (/^(Cron|Interval|Timeout)$/.test(n)) began(v, 'job', 'Scheduled')
        else if (/^(OnEvent|EventPattern|MessagePattern|SubscribeMessage|Process|HostListener)$/.test(n)) began(v, 'event', n)
      }
    }
  }

  // ---------- going through it ----------
  /** Code that goes round in circles in a way nobody thought of costs its own links, not the map. */
  let lost = 0
  function spared(f: () => void) {
    try {
      f()
    } catch (e) {
      if (!(e instanceof RangeError) || ++lost > 300) throw e
    }
  }
  function walkFn(f: Fu) {
    if (f.walked === round) return
    f.walked = round
    spared(() => walkIn(f))
  }
  function walkIn(f: Fu) {
    see(f.d.notes, f.sc)
    const s = inside(f)
    for (const p of f.d.ps) {
      const t = p.t ? typ(p.t, s) : null
      if (p.e) val(p.e, s, wantOf(t))
      if (p.pat.k !== 'id') taken(p.pat, ask(() => passed(f, f.d.ps.indexOf(p))), s)
    }
    const ret = f.d.ret ? typ(f.d.ret, s) : null
    see(f.d.code, s)
    if (f.d.gives) {
      const v = val(f.d.gives, s, wantOf(f.d.async ? unwrapped(ret) : ret))
      if (ret) tie(ret, v)
    }
    if (mode === 'write') marked(f, f.sc)
  }
  function walkClass(c: Cl) {
    if (c.walked === round) return
    c.walked = round
    see(c.d.notes, c.sc.up!)
    for (const s of c.d.supers) superOf(s.e, s.args, c.sc)
    const up = [...upsOf(c), ...c.d.impls.map((t) => typ(t, c.sc))]
    const still = scope(c.sc, { self: { k: 'cls', c } })
    see(c.d.code, still)
    for (const f of c.d.flds) {
      const fd = c.flds.get(f.n)!
      see(f.notes, c.sc.up!)
      const t = f.t ? typ(f.t, c.sc) : null
      if (f.e && !f.within && fd.d === f) val(f.e, fieldScope(c, f), wantOf(t))
    }
    for (const f of c.d.funs) if (!f.bare || f.own || c.d.kind === 'interface') walkFn(methodOf(c, f))
    if (mode !== 'learn' || !c.sym) return
    // which method carries out which
    for (const u of up) {
      if (u?.k !== 'inst') continue
      if (u.c.sym) carries(c.sym, u.c.sym)
      for (const [n, fs] of c.funs) {
        if (n === '<init>') continue
        const h = inClass(u.c, u.a, n, u)
        if (h?.sym && !h.fd) carries(symOf(fs[0], c.sc), h.sym)
        else if (h?.fd) { const s = symOf(fs[0], c.sc); if (s) h.fd.by.add(s) }
      }
    }
  }
  const fieldScope = (c: Cl, f: Fld): Sc => {
    const had = c.sc.kids.get(f) as Sc | undefined
    if (had) return had
    const s = scope(c.sc, { self: f.still ? { k: 'cls', c } : meOf(c) })
    c.sc.kids.set(f, s)
    return s
  }

  // ---------- all of it ----------
  const mods = files.map(({ ir }, no): Mo => {
    const mo: Mo = { d: ir, no, sc: null as never, exp: new Map(), stars: [], cjs: null }
    mo.sc = scope(null, { mo, tag: ir.path + '/' })
    byMod.set(ir, mo)
    return mo
  })
  // a module that takes every name of another needs that one first
  for (const m of mods) hoist(m.d.code.filter((e) => !hasStar(e)), m.sc)
  for (let i = 0; i < 2; i++) for (const m of mods) hoist(m.d.code.filter(hasStar), m.sc)
  const settle = () => {
    round++
    for (const m of mods) for (const e of m.d.code) spared(() => val(e, m.sc))
    forget()
  }
  mode = 'learn'
  settle()
  settle()
  mode = 'write'
  settle()

  // ---------- pages of a site whose folders are its addresses ----------
  const next = settings.some((s) => /(^|\/)package\.json$/.test(s.path) && /"next"\s*:/.test(s.text))
  if (next)
    for (const m of mods) {
      const hit = /(?:^|\/)(app|pages)\/(.*)\.[jt]sx?$/.exec(m.d.path)
      if (!hit) continue
      const parts = hit[2].split('/'), file = parts.at(-1)!
      const at = '/' + (hit[1] === 'app' ? parts.slice(0, -1) : file === 'index' ? parts.slice(0, -1) : parts).filter((x) => !/^[(@]/.test(x)).join('/')
      const show = (n: string, label: string) => { const b = valueOut(m, n), s = b && last(b).sym; if (s && ['function', 'method'].includes(s.kind!) && !begins.has(s)) begins.set(s, { kind: 'http', label }) }
      if (hit[1] === 'app' && file === 'route') for (const v of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) show(v, `${v} ${at}`)
      else if (hit[1] === 'app' ? file === 'page' : !/^_/.test(file)) show('default', `${/^api(\/|$)/.test(hit[2]) ? 'ANY' : 'GET'} ${at}`)
    }

  for (const [s, b] of begins) {
    let label = b.label
    if (b.kind === 'http') {
      const [verb, ...rest] = label.split(' ')
      let path = rest.join(' ')
      const seen = new Set<object>()
      for (let id = b.on; id && !seen.has(id); ) {
        seen.add(id)
        const own = prefixes.get(id), up = mounts.get(id)
        path = `${up?.path ?? ''}/${own ?? ''}/${path}`
        id = up?.on
      }
      label = `${verb} ${('/' + path).replace(/\/+/g, '/').replace(/(.)\/$/, '$1')}`
    }
    s.on = [b.kind, label]
  }
  const raw: RawFile[] = files.map(({ ir, lines }, no) => ({ path: ir.path, lines, libs: [...libLines[no]].sort((a, b) => a[0] - b[0]).map(([l, x]) => [l, ...x]) }))
  const order = (a: Pos, b: Pos) => a.file - b.file || a.line - b.line || a.col - b.col
  for (const s of symbols) s.refs = s.refs.sort(order).filter((r, i, all) => !i || order(r, all[i - 1]))
  symbols.sort((a, b) => order(a.def, b.def))
  return { files: raw, symbols, libs: [...libs.values()].map(({ name, pkg, uses }) => ({ name, pkg, uses })), stats }

  function hasStar(e: X): boolean {
    return (e.k === 'imp' && !!e.all) || (e.k === 'all' && e.es.some(hasStar))
  }
}

/** The address a router was made with, by the call that made it. */
export const prefixes = new WeakMap<object, string>()
export { bound }
