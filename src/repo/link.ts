import type { Lib, Pos, RawFile, RawIndex, RawSymbol } from '../types'
import type { Ex, FieldDecl, FileIr, FunDecl, P, Param, Ty, TypeDecl } from './ir'

/**
 * Finds out what every name in the code means, without building it: a small type checker that knows
 * the repo's own types, follows imports and inheritance, and knows the usual library containers
 * (List, Map, Optional, repositories) well enough to see through them. What it cannot tell, it leaves
 * out rather than guess, with one exception: a call on something unknown goes to the only function
 * in the repo with that name and number of arguments.
 */

// ---------- what is declared ----------

interface Cls {
  d: TypeDecl
  file: FileIr
  no: number
  outer: Cls | null
  /** com.x.Outer.Inner */
  fq: string
  inner: Map<string, Cls>
  fields: Map<string, Fld>
  funs: Map<string, Fun[]>
  sym: RawSymbol | null
  supers?: Val[]
}
interface Fld { d: FieldDecl; cls: Cls | null; no: number; file: FileIr; sym: RawSymbol | null; type?: Val | null; busy?: boolean }
interface Fun { d: FunDecl; cls: Cls | null; no: number; file: FileIr; sym: RawSymbol | null; type?: Val | null; busy?: boolean }

/** The type of a value: one of the repo's (`c`), a library's (`x`), or a type parameter (`v`). */
interface Val { c?: Cls; x?: string; v?: string; a: Val[]; /** The type itself, as in `Math.abs`. */ still?: boolean; /** A half-made object: what `builder()` gives. */ maker?: boolean }
type Env = Map<string, Val>

interface Scope {
  up: Scope | null
  vars: Map<string, Val | null>
  cls: Cls | null
  /** What an unqualified call may also be on: the object of `apply { }`, or of an extension. */
  on?: Val
  fun?: Fun | null
}

const ONE = new Set('List Set Collection Iterable Iterator ListIterator Optional Stream Queue Deque ArrayList LinkedList HashSet LinkedHashSet TreeSet PriorityQueue ArrayDeque Sequence MutableList MutableSet MutableCollection MutableIterator Array Mono Flux Flow StateFlow MutableStateFlow SharedFlow CompletableFuture CompletionStage Future Deferred Page Slice ResponseEntity HttpEntity AtomicReference ThreadLocal WeakReference Supplier Callable Provider ObjectProvider Lazy Result Class KClass LiveData MutableLiveData Single Observable Maybe State MutableState Call Response CopyOnWriteArrayList ConcurrentLinkedQueue Try'.split(' '))
const MAP = new Set('Map HashMap LinkedHashMap TreeMap ConcurrentHashMap ConcurrentMap MutableMap SortedMap NavigableMap EnumMap'.split(' '))
const KEEP = new Set('filter filterNot filterNotNull sorted sortedBy sortedByDescending sortedWith distinct distinctBy limit skip peek take takeLast takeWhile drop dropWhile findFirst findAny toList toSet toMutableList toMutableSet asSequence asFlow asIterable stream parallelStream iterator listIterator subList reversed reversedArray shuffled plus minus or onEach also intersect union subtract ifEmpty orEmpty parallel sequential onErrorResume doOnNext switchIfEmpty catch flowOn stateIn defaultIfEmpty plusElement copyOf collectList chunked iterator descendingIterator toTypedArray toCollection'.split(' '))
const TAKE = new Set('get getOrNull getOrDefault getOrElse getOrThrow orElse orElseThrow orElseGet orElseNull getFirst getLast first firstOrNull last lastOrNull next previous single singleOrNull find findLast remove removeFirst removeLast removeAt pop poll peek element elementAt elementAtOrNull join await block awaitSingle awaitSingleOrNull awaitFirst getBody body max min maxBy minBy maxByOrNull minByOrNull maxOrNull minOrNull reduce random invoke call getValue value getObject getIfAvailable getIfUnique getNow set'.split(' '))
const MAPS = new Set('map mapNotNull mapToObj thenApply mapIndexed'.split(' '))
const FLAT = new Set('flatMap flatMapIterable flatMapMany thenCompose flatten switchMap concatMap'.split(' '))
const PLAIN = new Set('String int long boolean Integer Long Boolean double Double float Float short Short byte Byte char Character Int Unit void Object Any UUID Instant LocalDate LocalDateTime Duration BigDecimal'.split(' '))
const SAME: Record<string, string> = { Integer: 'int', Int: 'int', Long: 'long', Boolean: 'boolean', Double: 'double', Float: 'float', Short: 'short', Byte: 'byte', Character: 'char', Char: 'char' }

const lib = (x: string, ...a: Val[]): Val => ({ x, a })
const any: Val = { a: [] }

export interface Linked {
  index: RawIndex
  stats: { calls: number; linked: number; guessed: number }
}

export function link(files: { ir: FileIr; lines: string[] }[], meta: RawIndex['meta'], ns = ''): Linked {
  const symbols: RawSymbol[] = []
  /** By full name. Modules of one repo may each have their own. */
  const classes = new Map<string, Cls[]>()
  const topFuns = new Map<string, Map<string, Fun[]>>()
  const topFlds = new Map<string, Map<string, Fld>>()
  const ids = new Set<string>()
  const extensions = new Map<string, Fun[]>()
  const extFields = new Map<string, Fld[]>()
  const byName = new Map<string, Fun[]>()
  const everyFun: Fun[] = [], everyFld: Fld[] = [], everyCls: Cls[] = []
  const stats = { calls: 0, linked: 0, guessed: 0 }

  const put = <T,>(m: Map<string, Map<string, T>>, a: string, b: string, v: T) => (m.get(a) ?? m.set(a, new Map()).get(a)!).set(b, v)
  const push = <T,>(m: Map<string, T[]>, k: string, v: T) => void (m.get(k) ?? m.set(k, []).get(k)!).push(v)

  const symbol = (desc: string, name: string, kind: string, no: number, p: P, body: RawSymbol['body']): RawSymbol => {
    let id = ns + desc
    for (let i = 2; ids.has(id); i++) id = `${ns}copy${i}/${desc}`
    ids.add(id)
    const s: RawSymbol = { id, name, kind, def: { file: no, line: p[0], col: p[1], len: p[2] }, body, refs: [] }
    symbols.push(s)
    return s
  }
  const quote = (n: string) => (/^[\w$]+$/.test(n) ? n : '`' + n + '`')

  function declareFun(d: FunDecl, cls: Cls | null, file: FileIr, no: number, at: string, seen: Map<string, number>, hidden: boolean): Fun {
    const n = d.kind === 'constructor' ? '`<init>`' : quote(d.n), nth = seen.get(n) ?? 0
    seen.set(n, nth + 1)
    const f: Fun = { d, cls, file, no, sym: hidden ? null : symbol(`${at}${n}(${nth ? '+' + nth : ''}).`, d.n, d.kind, no, d.p, d.body) }
    everyFun.push(f)
    if (d.kind !== 'constructor') push(byName, d.n, f)
    if (d.on) push(extensions, d.n, f)
    return f
  }
  function declareFld(d: FieldDecl, cls: Cls | null, file: FileIr, no: number, at: string, hidden: boolean): Fld {
    const f: Fld = { d, cls, file, no, sym: hidden ? null : symbol(`${at}${quote(d.n)}.`, d.n, d.kind, no, d.p, d.body) }
    everyFld.push(f)
    if (d.on) push(extFields, d.n, f)
    return f
  }
  /** `hidden`: an anonymous or local class. It has members to look up but nothing points at it. */
  function declare(d: TypeDecl, outer: Cls | null, file: FileIr, no: number, at: string, hidden = false): Cls {
    const desc = `${at}${quote(d.n || 'anon')}#`
    const c: Cls = { d, file, no, outer, fq: (outer ? outer.fq : file.pkg) + (outer || file.pkg ? '.' : '') + d.n, inner: new Map(), fields: new Map(), funs: new Map(), sym: hidden ? null : symbol(desc, d.n, d.kind, no, d.p, d.body) }
    everyCls.push(c)
    if (!hidden) push(classes, c.fq, c)
    for (const f of d.fields) c.fields.set(f.n, declareFld(f, c, file, no, desc, hidden))
    const seen = new Map<string, number>()
    for (const f of d.funs) push(c.funs, f.kind === 'constructor' ? '<init>' : f.n, declareFun(f, c, file, no, desc, seen, hidden))
    for (const t of d.types) c.inner.set(t.n, declare(t, c, file, no, desc, hidden))
    return c
  }

  const written = new Map<TypeDecl, Cls>()
  files.forEach(({ ir }, no) => {
    const at = ir.pkg ? ir.pkg.replace(/\./g, '/') + '/' : ''
    for (const t of ir.types) written.set(t, declare(t, null, ir, no, at))
    const own = at + (ir.path.slice(ir.path.lastIndexOf('/') + 1).replace(/\.kts?$/, 'Kt')) + '#', seen = new Map<string, number>()
    for (const f of ir.funs) {
      const m = topFuns.get(ir.pkg) ?? topFuns.set(ir.pkg, new Map()).get(ir.pkg)!
      push(m, f.n, declareFun(f, null, ir, no, own, seen, false))
    }
    for (const f of ir.fields) put(topFlds, ir.pkg, f.n, declareFld(f, null, ir, no, own, false))
  })

  // ---------- types ----------
  const imports = new Map<FileIr, { named: Map<string, FileIr['imports'][number]>; wide: string[] }>()
  for (const { ir } of files) imports.set(ir, { named: new Map(ir.imports.filter((i) => !i.all).map((i) => [i.as, i])), wide: ir.imports.filter((i) => i.all).map((i) => i.path) })

  /** How much of the way two files share: the same module's version of a name wins. */
  const close = (a: string, b: string) => {
    let i = 0
    while (i < a.length && a[i] === b[i]) i++
    return i
  }
  const classAt = (path: string, file: FileIr): Cls | null => {
    const all = classes.get(path)
    if (!all || all.length === 1) return all?.[0] ?? null
    return all.reduce((a, b) => (close(b.file.path, file.path) > close(a.file.path, file.path) ? b : a))
  }
  const topAt = (pkg: string, n: string, file: FileIr) => classAt(pkg ? `${pkg}.${n}` : n, file)

  /** A type written in the top of a file, or anywhere it can see. */
  function typeNamed(n: string, file: FileIr, cls: Cls | null, seen = new Set<Cls>()): Cls | null {
    for (let c = cls; c; c = c.outer) {
      if (c.d.n === n && c.sym) return c
      const t = innerNamed(c, n, seen)
      if (t) return t
    }
    const im = imports.get(file)!
    const named = im.named.get(n)
    if (named) return classAt(named.path, file) ?? null
    const near = topAt(file.pkg, n, file)
    if (near) return near
    for (const w of im.wide) {
      const t = topAt(w, n, file)
      if (t) return t
    }
    return null
  }
  function innerNamed(c: Cls, n: string, seen: Set<Cls>): Cls | null {
    if (seen.has(c)) return null
    seen.add(c)
    const own = c.inner.get(n) ?? companion(c)?.inner.get(n)
    if (own) return own
    for (const s of supersOf(c)) {
      const t = s.c && innerNamed(s.c, n, seen)
      if (t) return t
    }
    return null
  }
  const companion = (c: Cls) => {
    for (const t of c.inner.values()) if (t.d.companion) return t
    return null
  }

  let quiet = 0
  const libs = new Map<string, Lib & { no: number }>()
  const libLines = files.map(() => new Map<number, Set<number>>())
  const noteLib = (n: string, file: FileIr, no: number, line: number) => {
    const from = imports.get(file)!.named.get(n)
    if (!from || quiet || !line) return
    const l = libs.get(from.path) ?? libs.set(from.path, { name: n, pkg: from.path.slice(0, from.path.lastIndexOf('.')), uses: 0, no: libs.size }).get(from.path)!
    l.uses++
    ;(libLines[no].get(line) ?? libLines[no].set(line, new Set()).get(line)!).add(l.no)
  }
  const emit = (s: RawSymbol | null | undefined, no: number, p: P) => {
    if (s && !quiet && p[0]) s.refs.push({ file: no, line: p[0], col: p[1], len: p[2] })
  }

  const inScope = (n: string, cls: Cls | null, fun: Fun | null | undefined) => {
    if (fun?.d.tps.includes(n)) return true
    for (let c = cls; c; c = c.outer) if (c.d.tps.includes(n)) return true
    return false
  }
  /** The type somebody wrote; every part of it that is the repo's gets a reference. */
  function read(t: Ty | null, file: FileIr, no: number, cls: Cls | null, fun?: Fun | null): Val | null {
    if (!t) return null
    if (t.of) return lib('Array', read(t.of, file, no, cls, fun) ?? any)
    const a = t.args.map((x) => read(x, file, no, cls, fun) ?? any)
    if (!t.parts.length) return any
    const [head] = t.parts
    if (t.parts.length === 1 && inScope(head.n, cls, fun)) return { v: head.n, a: [] }
    let c = head.n.includes('.') ? (classAt(head.n, file) ?? null) : typeNamed(head.n, file, cls)
    let last = 0
    if (!c && t.parts.length > 1) {
      // written with its package
      let path = ''
      for (let i = 0; i < t.parts.length && !c; i++) {
        path += (i ? '.' : '') + t.parts[i].n
        c = classAt(path, file) ?? null
        last = i
      }
    }
    if (!c) {
      noteLib(head.n, file, no, head.p[0])
      const n = t.parts.at(-1)!.n
      return { x: n.slice(n.lastIndexOf('.') + 1), a }
    }
    emit(c.sym, no, t.parts[last].p)
    for (let i = last + 1; i < t.parts.length; i++) {
      const next: Cls | null = innerNamed(c, t.parts[i].n, new Set())
      if (!next) break
      c = next
      emit(c.sym, no, t.parts[i].p)
    }
    return { c, a }
  }
  const silently = <T,>(f: () => T): T => {
    quiet++
    try {
      return f()
    } finally {
      quiet--
    }
  }

  function supersOf(c: Cls): Val[] {
    if (c.supers) return c.supers
    c.supers = [] // a type that names itself on the way
    // looked up from around the class: its own members are not in sight yet
    const found = silently(() => c.d.supers.map((s) => read({ ...s }, c.file, c.no, c.outer ?? (c.d.tps.length ? { ...c, inner: new Map(), supers: [] } : null)) ?? any))
    return (c.supers = found)
  }

  const fill = (v: Val | null, env: Env): Val | null => {
    if (!v) return null
    if (v.v) return env.get(v.v) ?? v
    return v.a.length && env.size ? { ...v, a: v.a.map((x) => fill(x, env) ?? any) } : v
  }
  const envOf = (c: Cls, a: Val[]): Env => new Map(c.d.tps.map((n, i) => [n, a[i] ?? any]))

  /** Looks through a type and everything it extends; `see` may stop the search by answering true. */
  function climb(v: Val, see: (c: Cls, env: Env) => boolean | void, lib?: (v: Val) => boolean | void) {
    const seen = new Set<Cls>(), queue: Val[] = [v]
    for (let i = 0; i < queue.length; i++) {
      const { c, a, x } = queue[i]
      if (x && lib?.(queue[i])) return
      if (!c || seen.has(c)) continue
      seen.add(c)
      const env = envOf(c, a)
      if (see(c, env)) return
      const own = companion(c)
      if (own) queue.push({ c: own, a: [] })
      for (const s of supersOf(c)) queue.push(fill(s, env)!)
    }
  }
  const isA = (v: Val, c: Cls) => {
    let yes = false
    climb(v, (x) => (yes = x === c))
    return yes
  }

  // ---------- members ----------
  const typeOfField = (f: Fld): Val | null => {
    if (f.type !== undefined) return f.type
    if (f.busy) return null
    f.busy = true
    f.type = silently(() => read(f.d.t, f.file, f.no, f.cls) ?? (f.d.init ? value(f.d.init, { up: null, vars: new Map(), cls: f.cls }, f) : null))
    f.busy = false
    return f.type
  }
  const typeOfFun = (f: Fun): Val | null => {
    if (f.type !== undefined) return f.type
    if (f.busy) return null
    f.busy = true
    f.type = silently(() => (f.d.ret ? read(f.d.ret, f.file, f.no, f.cls, f) : f.d.gives ? value(f.d.gives, scopeOf(f), f) : null))
    f.busy = false
    return f.type
  }
  const scopeOf = (f: Fun): Scope => {
    const on = f.d.on ? silently(() => read(f.d.on!, f.file, f.no, f.cls, f)) : null
    return { up: null, vars: new Map(f.d.params.map((p) => [p.n, paramType(p, f)])), cls: f.cls, fun: f, on: on ?? undefined }
  }
  const paramType = (p: Param, f: Fun): Val | null => {
    const t = silently(() => read(p.t, f.file, f.no, f.cls, f))
    return t && p.rest ? lib('Array', t) : t
  }

  function fieldOf(v: Val, n: string): { f: Fld; env: Env } | null {
    let hit: { f: Fld; env: Env } | null = null
    climb(v, (c, env) => {
      const f = c.fields.get(n)
      if (f) hit = { f, env }
      return !!f
    })
    return hit
  }

  const count = (f: Fun, n: number) => {
    const ps = f.d.params, rest = ps.some((p) => p.rest)
    const least = ps.filter((p) => !p.optional && !p.rest).length
    return n >= least && (rest || n <= ps.length)
  }
  /** How well what is passed fits what is asked for. */
  const fit = (f: Fun, args: (Val | null)[], env: Env): number => {
    let score = 0
    args.forEach((a, i) => {
      const p = f.d.params[Math.min(i, f.d.params.length - 1)]
      const t = p && fill(silently(() => read(p.t, f.file, f.no, f.cls, f)), env)
      if (!a || !t || t.v) return
      if (a.c && t.c) score += a.c === t.c ? 3 : isA(a, t.c) ? 2 : -4
      else if (a.x && t.x) score += (SAME[a.x] ?? a.x) === (SAME[t.x] ?? t.x) ? 2 : PLAIN.has(a.x) && PLAIN.has(t.x) && t.x !== 'Object' && t.x !== 'Any' ? -3 : ONE.has(a.x) && PLAIN.has(t.x) && t.x !== 'Object' && t.x !== 'Any' ? -3 : 0
      else if ((a.c && t.x && PLAIN.has(t.x) && t.x !== 'Object' && t.x !== 'Any') || (a.x && PLAIN.has(a.x) && t.c)) score -= 4
    })
    return score
  }
  function best(all: { f: Fun; env: Env }[], args: (Val | null)[]): { f: Fun; env: Env } | null {
    const could = all.filter(({ f }) => count(f, args.length))
    if (!could.length) return all.length === 1 && all[0].f.file.lang === 'kotlin' ? all[0] : null
    let top = could[0], most = could.length > 1 ? fit(top.f, args, top.env) : 0
    for (const x of could.slice(1)) {
      const s = fit(x.f, args, x.env)
      if (s > most) [top, most] = [x, s]
    }
    return top
  }
  function funOf(v: Val, n: string, args: (Val | null)[]): { f: Fun; env: Env } | null {
    const all: { f: Fun; env: Env }[] = []
    climb(v, (c, env) => {
      for (const f of c.funs.get(n) ?? []) all.push({ f, env })
    })
    return all.length ? best(all, args) : null
  }
  /** What a type parameter of the function stands for, from what is passed. */
  function solve(f: Fun, args: (Val | null)[], env: Env): Env {
    if (!f.d.tps.length) return env
    const out = new Map(env)
    const match = (want: Val | null, got: Val | null) => {
      if (!want || !got) return
      if (want.v && f.d.tps.includes(want.v) && !out.has(want.v)) out.set(want.v, got.still ? any : got)
      else want.a.forEach((w, i) => match(w, got.a[i] ?? null))
    }
    args.forEach((a, i) => f.d.params[i] && match(silently(() => read(f.d.params[i].t, f.file, f.no, f.cls, f)), a))
    return out
  }

  /** getName(), isName(), setName() or name() where nothing but the field is written (Lombok, records, Kotlin seen from Java). */
  function accessor(v: Val, n: string, args: number): { f: Fld; env: Env; set: boolean } | null {
    const m = /^(get|is|set|with)([A-Z].*)$/.exec(n)
    const names = m ? [m[2][0].toLowerCase() + m[2].slice(1), m[2], n] : [n]
    for (const x of names) {
      const hit = fieldOf(v, x)
      if (!hit) continue
      const { d, cls } = hit.f
      const made = cls && (d.kind === 'property' || (cls.d.record && args === 0 && x === n) || [...cls.d.notes, ...d.notes].some((a) => /^(Data|Getter|Setter|Value|With|Accessors)$/.test(a)) || v.maker)
      if (made) return { ...hit, set: m?.[1] === 'set' || m?.[1] === 'with' }
    }
    return null
  }

  // ---------- what a library gives back ----------
  const elem = (v: Val): Val => (v.x && MAP.has(v.x) ? lib('Entry', ...v.a) : (v.a[0] ?? any))
  function hintsFor(v: Val | null, n: string): Val[] | null {
    if (!v?.x) return null
    if (MAP.has(v.x)) {
      if (/^(forEach|replaceAll|computeIfPresent|compute|merge)$/.test(n)) return v.a.length ? [v.a[0], v.a[1] ?? any] : null
      if (n === 'mapValues' || n === 'mapKeys' || n === 'map' || n === 'filter') return [lib('Entry', ...v.a)]
      return v.a.length ? [v.a[0]] : null
    }
    return ONE.has(v.x) && v.a[0] ? (/Indexed$/.test(n) ? [lib('int'), v.a[0]] : [v.a[0], v.a[0]]) : null
  }
  function libCall(v: Val, n: string, args: (Val | null)[]): Val | null {
    const x = v.x!
    if (x === 'KClass' && /^java/.test(n)) return v
    // give me one of these: retrofit.create(Api.class), mapper.readValue(text, User.class)
    const asked = args.find((a) => a && (a.x === 'Class' || a.x === 'KClass') && a.a[0]?.c)
    if (asked && /^(create|get|getBean|getInstance|getService|readValue|treeToValue|convertValue|fromJson|decodeFromString|mock|spy|getForObject|postForObject|bodyToMono|body|unwrap|cast|load|toEntity)$/.test(n)) return n === 'bodyToMono' ? lib('Mono', asked.a[0]) : asked.a[0]
    if (v.still) {
      if (/^(of|ofNullable|just|asList|copyOf|completedFuture|ok|success|listOf)$/.test(n) && args.length) return lib(x === 'Arrays' ? 'List' : x, args[0]?.x === 'Array' && x !== 'Optional' ? args[0].a[0] : (args[0] ?? any), args[1] ?? any)
      if (x === 'Collectors' || x === 'Comparator') return lib(x + '.' + n, ...args.map((a) => a ?? any))
      return null
    }
    if (MAP.has(x)) {
      if (/^(get|getOrDefault|getValue|getOrElse|getOrPut|remove|put|putIfAbsent|computeIfAbsent|computeIfPresent|compute|merge)$/.test(n)) return v.a[1] ?? null
      if (/^(values|getValues)$/.test(n)) return lib('Collection', v.a[1] ?? any)
      if (/^(keySet|keys|getKeys)$/.test(n)) return lib('Set', v.a[0] ?? any)
      if (/^(entrySet|entries|toList|asSequence)$/.test(n)) return lib('Set', lib('Entry', ...v.a))
      if (/^(filter|filterKeys|filterValues|toMap|toMutableMap|toSortedMap|plus|minus)$/.test(n)) return v
      if (n === 'map' || n === 'mapNotNull') return lib('List', args[0] ?? any)
      if (n === 'mapValues') return lib('Map', v.a[0] ?? any, args[0] ?? any)
      return null
    }
    if (x === 'Entry' || x === 'Pair') return /^(getKey|key|getFirst|first|component1)$/.test(n) ? (v.a[0] ?? null) : /^(getValue|value|getSecond|second|component2)$/.test(n) ? (v.a[1] ?? null) : null
    if (ONE.has(x)) {
      if (MAPS.has(n)) return lib(x, args[0] ?? any)
      if (FLAT.has(n)) return lib(x, args[0]?.a[0] ?? v.a[0]?.a[0] ?? any)
      if (n === 'collect' && args[0]?.x) {
        const [, how] = args[0].x.split('.')
        if (how === 'groupingBy') return lib('Map', args[0].a[0] ?? any, lib('List', elem(v)))
        if (how === 'toMap') return lib('Map', args[0].a[0] ?? any, args[0].a[1] ?? any)
        return lib(how === 'toSet' ? 'Set' : 'List', elem(v))
      }
      if (/^(groupBy|groupingBy)$/.test(n)) return lib('Map', args[0] ?? any, lib('List', elem(v)))
      if (n === 'associateBy') return lib('Map', args[0] ?? any, elem(v))
      if (n === 'associateWith') return lib('Map', elem(v), args[0] ?? any)
      if (n === 'associate' || n === 'toMap') return lib('Map', ...(args[0]?.a ?? v.a[0]?.a ?? []))
      if (n === 'partition') return lib('Pair', lib('List', elem(v)), lib('List', elem(v)))
      if (n === 'withIndex') return lib('List', any)
      if (KEEP.has(n)) return /^(findFirst|findAny)$/.test(n) ? lib('Optional', elem(v)) : n === 'toList' ? lib('List', elem(v)) : /tream$/.test(n) ? lib('Stream', elem(v)) : v
      if (TAKE.has(n)) return x === 'Stream' && /^(max|min|reduce)$/.test(n) ? lib('Optional', elem(v)) : elem(v)
    }
    // a Spring Data repository: Repository<Thing, Id>
    if (/(Repository|Dao)$/.test(x) && v.a[0]) {
      if (/^(findAll|saveAll|findAllById|saveAllAndFlush)/.test(n)) return lib('List', v.a[0])
      if (/^find|^get.*Optional/.test(n)) return /OrNull$/.test(n) ? v.a[0] : lib('Optional', v.a[0])
      if (/^(save|saveAndFlush|getOne|getById|getReferenceById|insert)$/.test(n)) return v.a[0]
    }
    if (x === 'String' && /^(trim|toLowerCase|toUpperCase|substring|replace|strip|concat|lowercase|uppercase)/.test(n)) return v
    return null
  }

  // ---------- code ----------
  function lookup(n: string, s: Scope): { v: Val | null } | null {
    for (let x: Scope | null = s; x; x = x.up) if (x.vars.has(n)) return { v: x.vars.get(n)! }
    return null
  }
  /** Everything an unqualified name may be a member of, nearest first. */
  function* around(s: Scope): Generator<Val> {
    const done = new Set<Cls>()
    for (let x: Scope | null = s; x; x = x.up) {
      if (x.on) yield x.on
      for (let c = x.cls; c; c = c.outer) {
        if (done.has(c)) continue
        done.add(c)
        yield { c, a: c.d.tps.map((v) => ({ v, a: [] })) }
      }
    }
  }

  function value(e: Ex, s: Scope, w: { file: FileIr; no: number }, hint: Val[] | null = null): Val | null {
    const { file, no } = w
    const cls = clsOf(s), fun = funIn(s)
    const run = (es: Ex[], sc: Scope = s) => {
      let last: Val | null = null
      for (const x of es) last = value(x, sc, w, hint)
      return last
    }
    switch (e.k) {
      case 'lit':
        return e.n ? lib(e.n) : null
      case 'name': {
        const local = lookup(e.n, s)
        if (local) return local.v
        for (const v of around(s)) {
          const hit = fieldOf(v, e.n)
          if (hit) {
            emit(hit.f.sym, no, e.p)
            return fill(typeOfField(hit.f), hit.env)
          }
          const seen = file.lang === 'kotlin' ? kotlinGet(v, e.n, e.p, no) : null
          if (seen) return seen.v
        }
        const im = imports.get(file)!
        const from = im.named.get(e.n)
        if (from) {
          const owner = classAt(from.path.slice(0, from.path.lastIndexOf('.')), file), last = from.path.slice(from.path.lastIndexOf('.') + 1)
          const hit = (owner && fieldOf({ c: owner, a: [] }, last)?.f) ?? topFlds.get(from.path.slice(0, from.path.lastIndexOf('.')))?.get(last)
          if (hit) {
            emit(hit.sym, no, e.p)
            return typeOfField(hit)
          }
        }
        for (const pkg of [file.pkg, ...im.wide]) {
          const c = classAt(pkg, file)
          const hit = topFlds.get(pkg)?.get(e.n) ?? (c && fieldOf({ c, a: [] }, e.n)?.f)
          if (hit) {
            emit(hit.sym, no, e.p)
            return typeOfField(hit)
          }
        }
        const c = typeNamed(e.n, file, cls)
        if (c) {
          emit(c.sym, no, e.p)
          return { c, a: [], still: true }
        }
        if (/^[A-Z]/.test(e.n)) {
          noteLib(e.n, file, no, e.p[0])
          return { x: e.n, a: [], still: true }
        }
        return null
      }
      case 'this': {
        if (e.label) for (let c = cls; c; c = c.outer) if (c.d.n === e.label) return { c, a: [] }
        for (let x: Scope | null = s; x; x = x.up) if (x.on) return x.on
        return cls ? { c: cls, a: cls.d.tps.map((v) => ({ v, a: [] })) } : null
      }
      case 'super': {
        const up = cls ? supersOf(cls) : []
        return up.find((v) => v.c) ?? up[0] ?? null
      }
      case 'get': {
        const path = dotted(e)
        if (path && !lookup(path.split('.')[0], s)) {
          const c = classAt(path, file)
          if (c) {
            emit(c.sym, no, e.p)
            return { c, a: [], still: true }
          }
        }
        const o = value(e.o, s, w, hint)
        if (!o) return null
        if (o.c) {
          if (o.still) {
            const t = innerNamed(o.c, e.n, new Set())
            if (t && !fieldOf(o, e.n)) {
              emit(t.sym, no, e.p)
              return { c: t, a: [], still: true }
            }
          }
          const hit = fieldOf(o, e.n)
          if (hit) {
            emit(hit.f.sym, no, e.p)
            return fill(typeOfField(hit.f), hit.env)
          }
        }
        if (file.lang === 'kotlin') {
          const got = kotlinGet(o, e.n, e.p, no)
          if (got) return got.v
          const ext = extFields.get(e.n)?.find((f) => suits(f, o))
          if (ext) {
            emit(ext.sym, no, e.p)
            return typeOfField(ext)
          }
          if (o.x) return libCall(o, e.n, [])
        }
        return null
      }
      case 'call':
        return call(e, s, w, hint)
      case 'new': {
        const t = read(e.t, file, no, cls, fun)
        const args = e.args.map((a) => value(a, s, w))
        if (t?.c) made(t, args, no, e.t.parts.at(-1)?.p, true)
        if (e.body) {
          const c = declare(e.body, cls, file, no, '', true)
          c.supers = [t ?? any]
          within(c, s)
        }
        return t && !t.a.length && t.c?.d.tps.length && hint ? { ...t, a: hint } : t
      }
      case 'self': {
        const args = e.args.map((a) => value(a, s, w))
        const t = cls && (e.up ? supersOf(cls).find((v) => v.c && v.c.d.kind === 'class') : { c: cls, a: [] })
        if (t?.c) made(t, args, no, e.p, false)
        return null
      }
      case 'lam': {
        const vars = new Map<string, Val | null>()
        e.ps.forEach((p, i) => vars.set(p.n, read(p.t, file, no, cls, fun) ?? hint?.[i] ?? null))
        if (e.it) vars.set('it', hint?.[0] ?? null)
        const inner: Scope = { up: s, vars, cls: null }
        let last: Val | null = null
        for (const x of e.body) last = value(x, inner, w, null)
        // a block says what it gives with `return`; a single expression, or Kotlin's last line, is it
        return e.body.length === 1 || file.lang === 'kotlin' ? last : given(e.body, inner, w)
      }
      case 'ref': {
        const o = e.t ? read(e.t, file, no, cls, fun) : e.o ? value(e.o, s, w) : null
        if (e.n === 'new') {
          const t = o?.c ? o : null
          if (t) made(t, [hint?.[0] ?? null], no, undefined, true)
          return o ? { ...o, still: false } : null
        }
        const owners = o ? [o] : [...around(s)]
        for (const v of owners) {
          if (v.c) {
            const all: { f: Fun; env: Env }[] = []
            climb(v, (c, env) => {
              for (const f of c.funs.get(e.n) ?? []) all.push({ f, env })
            })
            if (all.length) {
              // Type::method takes the object first, object::method does not
              const hit = (hint && best(all, v.still ? [hint[0]] : hint.slice(0, 1))) ?? all[0]
              emit(hit.f.sym, no, e.p)
              return fill(typeOfFun(hit.f), hit.env)
            }
            const got = accessor(v, e.n, 0) ?? (file.lang === 'kotlin' ? fieldOf(v, e.n) : null)
            if (got) {
              emit(got.f.sym, no, e.p)
              return fill(typeOfField(got.f), got.env)
            }
          }
        }
        if (!o) {
          const f = topFun(e.n, file, [])
          if (f) {
            emit(f.sym, no, e.p)
            return typeOfFun(f)
          }
        }
        return o?.x ? libCall({ ...o, still: false, a: hint?.[0]?.a ?? o.a }, e.n, []) : null
      }
      case 'cast': {
        if (e.e) value(e.e, s, w)
        return read(e.t, file, no, cls, fun)
      }
      case 'type':
        read(e.t, file, no, cls, fun)
        return null
      case 'at': {
        const o = value(e.o, s, w)
        e.i.forEach((i) => value(i, s, w))
        if (!o) return null
        if (o.c) {
          const hit = funOf(o, 'get', e.i.map(() => null))
          return hit ? fill(typeOfFun(hit.f), hit.env) : null
        }
        return o.x && MAP.has(o.x) ? (o.a[1] ?? null) : elem(o)
      }
      case 'all': {
        let out: Val | null = null
        for (const x of e.es) {
          const v = value(x, s, w, hint)
          if (!out && e.out.includes(x)) out = v
        }
        if (!out) for (const x of e.out) if (!e.es.includes(x)) out ??= silently(() => value(x, s, w, hint))
        return out
      }
      case 'block':
        return run(e.es, { up: s, vars: new Map(), cls: null })
      case 'var': {
        const t = read(e.t, file, no, cls, fun)
        const v = e.e ? value(e.e, s, w, t?.a ?? null) : null
        s.vars.set(e.n, t ?? (v?.still ? { ...v, still: false } : v))
        return null
      }
      case 'each': {
        const t = read(e.t, file, no, cls, fun)
        const v = value(e.e, s, w)
        const inner: Scope = { up: s, vars: new Map([[e.n, t ?? (v ? elem(v) : null)]]), cls: null }
        run(e.body, inner)
        return null
      }
      case 'decl': {
        const c = declare(e.d, cls, file, no, '', true)
        s.vars.set(e.d.n, null)
        within(c, s)
        return null
      }
      case 'fun': {
        const f: Fun = { d: e.d, cls, file, no, sym: null }
        const own = scopeOf(f)
        run(e.d.code, { ...own, up: s, cls: null })
        return null
      }
    }
  }

  const dotted = (e: Ex): string | null => (e.k === 'name' ? e.n : e.k === 'get' ? ((p) => p && `${p}.${e.n}`)(dotted(e.o)) : null)
  const clsOf = (s: Scope): Cls | null => {
    for (let x: Scope | null = s; x; x = x.up) if (x.cls) return x.cls
    return null
  }
  const funIn = (s: Scope): Fun | null => {
    for (let x: Scope | null = s; x; x = x.up) if (x.fun) return x.fun
    return null
  }
  /** What the last expression of a Java block lambda is; its `return` is an 'all' holding one expression. */
  const given = (es: Ex[], s: Scope, w: { file: FileIr; no: number }): Val | null => {
    const last = es.at(-1)
    return last?.k === 'all' && last.es.length === 1 ? silently(() => value(last.es[0], s, w)) : null
  }

  /** `x.name` in Kotlin where Java wrote getName(). */
  function kotlinGet(v: Val, n: string, p: P, no: number): { v: Val | null } | null {
    if (!v.c || v.c.file.lang !== 'java') return null
    const big = n[0].toUpperCase() + n.slice(1)
    for (const m of ['get' + big, n, 'is' + big]) {
      const hit = m === n && !/^is[A-Z]/.test(n) ? null : funOf(v, m, [])
      if (hit) {
        emit(hit.f.sym, no, p)
        return { v: fill(typeOfFun(hit.f), hit.env) }
      }
    }
    return null
  }

  const suits = (f: Fun | Fld, v: Val): boolean => {
    const t = silently(() => read(f.d.on!, f.file, f.no, f.cls, 'params' in f.d ? (f as Fun) : null))
    if (!t) return false
    return t.v ? true : t.c ? !!v.c && isA(v, t.c) : t.x ? t.x === v.x || t.x === 'Any' || (!!v.x && ONE.has(t.x) && ONE.has(v.x)) || (!!v.c && supersOf(v.c).some((s) => s.x === t.x)) : false
  }

  /** An object is built: its written constructor, or else its type (which `read` has already noted). */
  function made(t: Val, args: (Val | null)[], no: number, p: P | undefined, once: boolean) {
    const all = (t.c!.funs.get('<init>') ?? []).map((f) => ({ f, env: envOf(t.c!, t.a) }))
    const hit = all.length ? best(all, args) : null
    if (!hit?.f.sym || !p) return
    // the name stands for the constructor, not the type
    if (once && !quiet && t.c!.sym) {
      const refs = t.c!.sym.refs, last = refs.at(-1)
      if (last && last.file === no && last.line === p[0] && last.col === p[1]) refs.pop()
    }
    emit(hit.f.sym, no, p)
  }

  function topFun(n: string, file: FileIr, args: (Val | null)[]): Fun | null {
    const im = imports.get(file)!
    const from = im.named.get(n)
    const all: { f: Fun; env: Env }[] = []
    const add = (fs: Fun[] | undefined) => fs?.forEach((f) => all.push({ f, env: new Map() }))
    if (from) {
      const at = from.path.lastIndexOf('.'), pkg = from.path.slice(0, at), last = from.path.slice(at + 1)
      add(topFuns.get(pkg)?.get(last))
      const c = classAt(pkg, file)
      if (c) climb({ c, a: [] }, (x) => add(x.funs.get(last)))
    }
    for (const pkg of [file.pkg, ...im.wide]) {
      add(topFuns.get(pkg)?.get(n))
      const c = classAt(pkg, file)
      if (c && pkg !== file.pkg) climb({ c, a: [] }, (x) => add(x.funs.get(n)))
    }
    return best(all, args)?.f ?? null
  }

  function call(e: Extract<Ex, { k: 'call' }>, s: Scope, w: { file: FileIr; no: number }, hint: Val[] | null): Val | null {
    const { file, no } = w
    const kotlin = file.lang === 'kotlin'
    if (!quiet) stats.calls++
    const o = e.o ? value(e.o, s, w, hint) : null
    // Kotlin's scope functions run their block on or with the object
    if (kotlin && /^(let|also|apply|run|with|takeIf|takeUnless|use)$/.test(e.n)) {
      const lam = e.args.at(-1), on = e.n === 'with' && !e.o ? value(e.args[0], s, w) : o
      if (lam?.k === 'lam' && (e.o || e.n === 'with')) {
        const inner = value(lam, /^(apply|run|with)$/.test(e.n) ? { up: s, vars: new Map(), cls: null, on: on ?? undefined } : s, w, on ? [on] : null)
        return /^(let|run|with|use)$/.test(e.n) ? inner : on
      }
    }
    const pass = hintsFor(o, e.n) ?? (o?.x && !o.still ? null : hint)
    const args = e.args.map((a) => value(a, s, w, pass))
    const done = (f: Fun, env: Env, on: Val | null): Val | null => {
      emit(f.sym, no, e.p)
      if (!quiet) stats.linked++
      // a lambda passed to the repo's own function: now it is known what it is given
      return fill(typeOfFun(f), solve(f, args, on ? env : new Map(env)))
    }
    const field = (hit: { f: Fld; env: Env; set: boolean }, on: Val) => {
      emit(hit.f.sym, no, e.p)
      if (!quiet) stats.linked++
      return on.maker || (hit.set && args.length) ? on : fill(typeOfField(hit.f), hit.env)
    }
    const construct = (c: Cls): Val => {
      emit(c.sym, no, e.p)
      if (!quiet) stats.linked++
      const t: Val = { c, a: c.d.tps.map((_, i) => args[i] ?? any) }
      made(t, args, no, e.p, true)
      return t
    }

    if (!e.o) {
      const local = lookup(e.n, s)
      if (kotlin && local && !local.v?.c) return null // a function kept in a variable
      for (const v of around(s)) {
        if (v.c) {
          const hit = funOf(v, e.n, args)
          if (hit) return done(hit.f, hit.env, v)
          const got = kotlin ? null : accessor(v, e.n, args.length)
          if (got && got.f.d.n !== e.n) return field(got, v)
          const t = kotlin ? innerNamed(v.c, e.n, new Set()) : null
          if (t) return construct(t)
        }
        if (kotlin) {
          const ext = extensions.get(e.n)?.filter((f) => suits(f, v)).map((f) => ({ f, env: new Map() as Env }))
          const hit = ext?.length ? best(ext, args) : null
          if (hit) return done(hit.f, hit.env, v)
        }
        if (v.x && ONE.has(v.x)) {
          const got = libCall(v, e.n, args)
          if (got) return got
        }
        // a method its library supertype gives it, such as a repository's
        let given: Val | null = null
        if (v.c) climb(v, () => false, (l) => !!(given = libCall(l, e.n, args)))
        if (given) return given
      }
      const top = topFun(e.n, file, args)
      if (top) return done(top, new Map(), null)
      const c = kotlin ? typeNamed(e.n, file, clsOf(s)) : null
      if (c) return construct(c)
      if (kotlin) {
        if (/^(listOf|mutableListOf|setOf|mutableSetOf|arrayOf|sequenceOf|flowOf|listOfNotNull|arrayListOf|MutableStateFlow|mutableStateOf)$/.test(e.n)) return lib(/[sS]et/.test(e.n) ? 'Set' : 'List', args.find((a) => a) ?? any)
        if (/^(mapOf|mutableMapOf|hashMapOf|linkedMapOf)$/.test(e.n)) return lib('Map', ...(args[0]?.a ?? []))
        if (/^(requireNotNull|checkNotNull)$/.test(e.n)) return args[0]
        if (/^(runBlocking|withContext|coroutineScope|async|remember|runCatching|synchronized|measured)$/.test(e.n)) return args.at(-1) ?? null
        if (/^[A-Z]/.test(e.n)) {
          noteLib(e.n, file, no, e.p[0])
          return { x: e.n, a: [] }
        }
      }
      return null
    }

    if (o?.c) {
      const hit = funOf(o, e.n, args)
      if (hit) return done(hit.f, hit.env, o)
      if (o.maker && /^build$/.test(e.n)) return { c: o.c, a: o.a }
      if (/^(builder|toBuilder)$/.test(e.n)) return { ...o, still: false, maker: true }
      if (o.c.d.kind === 'enum' && o.still && e.n === 'valueOf') return { c: o.c, a: [] }
      if (o.c.d.kind === 'enum' && o.still && e.n === 'values') return lib('Array', { c: o.c, a: [] })
      if (kotlin && e.n === 'copy') return o
      const got = accessor(o, e.n, args.length)
      if (got) return field(got, o)
      const t = kotlin ? innerNamed(o.c, e.n, new Set()) : null
      if (t) return construct(t)
      let given: Val | null = null
      climb(o, () => false, (l) => !!(given = libCall(l, e.n, args)))
      if (given) return given
    }
    if (o) {
      const ext = extensions.get(e.n)?.filter((f) => suits(f, o)).map((f) => ({ f, env: new Map() as Env }))
      const hit = ext?.length ? best(ext, args) : null
      if (hit) return done(hit.f, new Map([...hit.env, ...o.a.map((x, i) => [hit.f.d.tps[i] ?? '', x] as const)]), o)
      // the receiver is a library's, and whether it extends what the function is written for is not known
      if (kotlin && !o.c && !(o.x && PLAIN.has(o.x)) && !COMMON.has(e.n)) {
        const loose = (extensions.get(e.n) ?? []).filter((f) => count(f, args.length) && !silently(() => read(f.d.on!, f.file, f.no, f.cls, f))?.c)
        if (loose.length === 1 && loose[0].sym) {
          if (!quiet) stats.guessed++
          return done(loose[0], new Map(), null)
        }
      }
      if (e.n === 'to' && args.length === 1 && kotlin) return lib('Pair', o, args[0] ?? any)
      // what a library gives back is the library's, unless it is known to be a container of ours
      if (o.x) return libCall(o, e.n, args) ?? lib('?')
      if (o.c) return null
    }
    if (kotlin && e.o.k !== 'name') {
      // com.x.Thing(...)
      const path = dotted({ k: 'get', o: e.o, n: e.n, p: e.p }), c = path ? classAt(path, file) : null
      if (c) return construct(c)
    }
    // on something unknown: only when there is just one function it can be
    const only = (byName.get(e.n) ?? []).filter((f) => count(f, args.length))
    if (only.length === 1 && only[0].sym && only[0].cls && e.n.length > 3 && !COMMON.has(e.n)) {
      if (!quiet) stats.guessed++
      return done(only[0], new Map(), null)
    }
    return null
  }

  /** The code of a type: its initialisers, its fields' values and its functions. */
  function within(c: Cls, up: Scope | null) {
    const w = { file: c.file, no: c.no }
    const own: Scope = { up, vars: new Map(), cls: c }
    // around the class, so that `extends Base` is not looked for inside Base
    if (c.sym) for (const s of c.d.supers) read(s, c.file, c.no, c.outer ?? (c.d.tps.length ? { ...c, inner: new Map(), supers: [], sym: null } : null))
    const params: Scope = { up: own, vars: new Map((c.d.ctor ?? []).map((p) => [p.n, silently(() => read(p.t, c.file, c.no, c))])), cls: null }
    for (const p of c.d.ctor ?? []) read(p.t, c.file, c.no, c)
    // `val x` in the constructor is a property: a use of x in the class is a use of it
    for (const f of c.d.fields) if (f.param) params.vars.delete(f.n)
    for (const e of c.d.code) value(e, params, w)
    for (const f of c.fields.values()) fieldCode(f, params)
    for (const fs of c.funs.values()) for (const f of fs) funCode(f, own)
    for (const t of c.inner.values()) within(t, up)
  }
  function fieldCode(f: Fld, up: Scope | null) {
    if (!f.d.param || f.cls?.d.record) read(f.d.t, f.file, f.no, f.cls)
    if (f.d.on) read(f.d.on, f.file, f.no, f.cls)
    const on = f.d.on ? silently(() => read(f.d.on!, f.file, f.no, f.cls)) : null
    if (f.d.init) value(f.d.init, { up, vars: new Map(), cls: f.cls, on: on ?? undefined }, f, silently(() => read(f.d.t, f.file, f.no, f.cls))?.a ?? null)
  }
  function funCode(f: Fun, up: Scope | null) {
    read(f.d.ret, f.file, f.no, f.cls, f)
    for (const p of f.d.params) read(p.t, f.file, f.no, f.cls, f)
    if (f.d.on) read(f.d.on, f.file, f.no, f.cls, f)
    const s: Scope = { ...scopeOf(f), up }
    for (const e of f.d.code) value(e, s, f)
  }

  files.forEach(({ ir }, no) => {
    for (const i of ir.imports) {
      const c = classAt(i.path, ir)
      if (c) emit(c.sym, no, i.p)
      else {
        const at = i.path.lastIndexOf('.'), pkg = i.path.slice(0, at), n = i.path.slice(at + 1)
        const owner = classAt(pkg, ir)
        const hit = topFuns.get(pkg)?.get(n)?.[0]?.sym ?? topFlds.get(pkg)?.get(n)?.sym ?? owner?.funs.get(n)?.[0]?.sym ?? owner?.fields.get(n)?.sym
        emit(hit, no, i.p)
      }
    }
    for (const t of ir.types) within(written.get(t)!, null)
    for (const e of ir.code) value(e, { up: null, vars: new Map(), cls: null }, { file: ir, no })
  })
  for (const f of everyFld) if (!f.cls && f.sym) fieldCode(f, null)
  for (const f of everyFun) if (!f.cls && f.sym) funCode(f, null)

  // ---------- which function carries out which ----------
  for (const c of everyCls) {
    if (!c.sym) continue
    const up = supersOf(c).filter((v) => v.c)
    if (up.length) c.sym.impl = up.map((v) => v.c!.sym?.id).filter((x) => x != null)
    for (const fs of c.funs.values())
      for (const f of fs) {
        if (f.d.kind === 'constructor') continue
        const over = new Set<string>()
        for (const v of up)
          climb(v, (x) => {
            const same = (x.funs.get(f.d.n) ?? []).filter((g) => g.d.params.length === f.d.params.length)
            const hit = same.length > 1 ? best(same.map((g) => ({ f: g, env: new Map() as Env })), f.d.params.map((p) => paramType(p, f)))?.f : same[0]
            if (hit?.sym) over.add(hit.sym.id)
          })
        if (over.size) f.sym!.impl = [...over]
      }
  }

  const raw: RawFile[] = files.map(({ ir, lines }, no) => ({ path: ir.path, lines, libs: [...libLines[no]].sort((a, b) => a[0] - b[0]).map(([l, ids]) => [l, ...ids]) }))
  const order = (a: Pos, b: Pos) => a.file - b.file || a.line - b.line || a.col - b.col
  for (const s of symbols) s.refs = s.refs.sort(order).filter((r, i, all) => !i || order(r, all[i - 1]))
  return { index: { meta: { ...meta, stats: { symbols: symbols.length, refs: symbols.reduce((n, s) => n + s.refs.length, 0), files: files.length, libs: libs.size } }, files: raw, symbols, libs: [...libs.values()].map(({ name, pkg, uses }) => ({ name, pkg, uses })) }, stats }
}

/** Names every library has too: one function called this in the repo proves nothing. */
const COMMON = new Set('save find delete update create build send close start stop open read write next size length name value code text status message data json body path error warn info debug trace parse format apply accept test andThen print println equals hashCode toString compareTo isEmpty contains containsKey matches header headers method param authenticate authorize filter execute submit await get set list add remove clear flush commit rollback'.split(' '))
