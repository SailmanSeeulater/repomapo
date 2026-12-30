import { prefixes, type V, type Want } from './link-mod'
import type { X } from './mod-ir'

/** What the libraries everybody uses give back: arrays, maps, promises, React, a few stores and web frameworks. */

type Lib = Extract<V, { k: 'lib' }>
interface Tools {
  call: (v: V, ...a: (V | null)[]) => V | null
  elem: (v: V | null) => V | null
  either: (vs: (V | null)[]) => V | null
  at: (v: V, n: string) => V | null
}
const lib = (n: string, ...a: (V | null)[]): V => ({ k: 'lib', n, a })
const tup = (...a: (V | null)[]): V => ({ k: 'tup', a })

/** One name for the same sort of thing. */
export const NORM: Record<string, string> = {
  ReadonlyArray: 'Array', Iterable: 'Array', Iterator: 'Array', IterableIterator: 'Array', AsyncIterable: 'Array', AsyncIterator: 'Array', AsyncGenerator: 'Array', Generator: 'Array', ArrayLike: 'Array', NonEmptyArray: 'Array',
  list: 'Array', List: 'Array', Sequence: 'Array', MutableSequence: 'Array', Collection: 'Array', deque: 'Array', Deque: 'Array', frozenset: 'Set', FrozenSet: 'Set', set: 'Set', AbstractSet: 'Set', ReadonlySet: 'Set', WeakSet: 'Set',
  dict: 'Map', Dict: 'Map', Mapping: 'Map', MutableMapping: 'Map', defaultdict: 'Map', DefaultDict: 'Map', OrderedDict: 'Map', Record: 'Map', ReadonlyMap: 'Map', WeakMap: 'Map',
  Awaitable: 'Promise', PromiseLike: 'Promise', Future: 'Promise', Task: 'Promise', MutableRefObject: 'Ref', RefObject: 'Ref', LegacyRef: 'Ref',
  str: 'string', int: 'number', float: 'number', bool: 'boolean', Any: '?', object: '?', Manager: 'QuerySet', AsyncSession: 'Session', BaseModel: 'Model', SQLModel: 'Model', DeclarativeBase: 'Model',
}

export const unwrapped = (v: V | null): V | null => (v?.k === 'lib' && v.n === 'Promise' ? unwrapped(v.a[0] ?? null) : v?.k === 'or' ? ({ k: 'or', a: v.a.flatMap((x) => { const y = unwrapped(x); return y ? (y.k === 'or' ? y.a : [y]) : [] }) } as V) : v)

const SAME = /^(filter|slice|sort|reverse|concat|toSorted|toReversed|toSpliced|with|fill|splice|copy|copyWithin|union|intersection|difference|symmetric_difference|exclude|order_by|distinct|all|select_related|prefetch_related|annotate|using|only|defer|none|iterator|limit|offset|options|where|join|outerjoin|filter_by|having|group_by|execution_options|unique|scalars|with_for_update|values)$/
const ONE = /^(find|findLast|at|pop|shift|get|first|last|one|one_or_none|scalar|scalar_one|scalar_one_or_none|get_or_404|first_or_404|create|earliest|latest|__getitem__|next)$/

export function libGet(v: Lib, n: string): V | null {
  if (v.n === 'Ref' && n === 'current') return v.a[0] ?? null
  if (v.n === 'Store' && (n === 'getState' || n === 'getInitialState')) return lib('Getter', v.a[0] ?? null)
  if (v.n === 'Context') return n === 'Provider' ? null : null
  if (/^(Query|Response)$/.test(v.n) && n === 'data') return v.a[0] ?? null
  if (v.n === 'QuerySet' && n === 'objects') return v
  if (v.n === 'Model' && n === 'objects') return lib('QuerySet', v.a[0] ?? null)
  return null
}

/** `n` is the method; "" when the value itself is called. */
export function libCall(v: Lib, n: string, args: (V | null)[], t: Tools): V | null {
  const [a] = v.a, given = (i: number) => (args[i] ? t.call(args[i]!, a ?? null) : null)
  if (!n) {
    if (v.n === 'Getter' || v.n === 'Callable') return a ?? null
    if (v.n === 'Store') return args[0] ? t.call(args[0], a ?? null) : (a ?? null)
    if (v.n === 'Create') return args[0] ? lib('Store', a ?? unwrapped(t.call(args[0], null, null))) : v
    return null
  }
  switch (v.n) {
    case 'Array':
    case 'Set':
    case 'QuerySet':
      if (n === 'map') return lib('Array', given(0))
      if (n === 'flatMap') return lib('Array', t.elem(given(0)) ?? given(0))
      if (n === 'reduce' || n === 'reduceRight') return args[1] ?? a ?? null
      if (n === 'flat') return lib('Array', t.elem(a ?? null) ?? a ?? null)
      if (n === 'entries') return lib('Array', tup(lib('number'), a ?? null))
      if (n === 'keys' && v.n === 'Array') return lib('Array', lib('number'))
      if (n === 'values' || n === 'keys') return lib('Array', a ?? null)
      if (n === 'join') return lib('string')
      if (/^(get_or_create|update_or_create)$/.test(n)) return tup(a ?? null, lib('boolean'))
      if (n === 'filter' && v.n === 'Array') return v
      if (n === 'all' && v.n === 'Array') return v
      return SAME.test(n) ? v : ONE.test(n) ? (a ?? null) : null
    case 'Map':
      if (/^(get|pop|setdefault|__getitem__)$/.test(n)) return t.either([v.a[1] ?? null, args[1] ?? null])
      if (n === 'values') return lib('Array', v.a[1] ?? null)
      if (n === 'keys') return lib('Array', a ?? null)
      if (n === 'entries' || n === 'items') return lib('Array', tup(a ?? null, v.a[1] ?? null))
      return n === 'copy' || n === 'set' ? v : null
    case 'Promise':
      if (n === 'then') return lib('Promise', unwrapped(args[0] ? t.call(args[0], unwrapped(a ?? null)) : null))
      return n === 'catch' || n === 'finally' ? v : n === 'result' ? (a ?? null) : null
    case 'string':
      return /^(split|splitlines|match)$/.test(n) ? lib('Array', v) : /^(encode)$/.test(n) ? lib('bytes') : /^(indexOf|length|search|charCodeAt|find|count)$/.test(n) ? lib('number') : /^(includes|startsWith|endsWith|startswith|endswith|isdigit)$/.test(n) ? lib('boolean') : v
    case 'Model':
      return n === 'objects' ? lib('QuerySet', a ?? null) : /^(model_validate|parse_obj|model_validate_json|parse_raw|from_orm|model_copy|copy|construct|model_construct)$/.test(n) ? (a ?? null) : null
    case 'ContextVar':
      return n === 'get' ? (a ?? null) : null
    case 'Router':
      return n === 'route' ? v : null
    case 'Store':
      return n === 'getState' || n === 'getInitialState' ? (a ?? null) : null
    case 'Session':
      return /^(query)$/.test(n) ? lib('QuerySet', made(args[0])) : /^(get|merge|get_one)$/.test(n) ? made(args[0]) : /^(exec|execute|scalars)$/.test(n) ? (args[0] ?? null) : /^(scalar)$/.test(n) ? t.elem(args[0] ?? null) : null
    default:
      return null
  }
}
/** An object of a class that is passed as itself. */
const made = (v: V | null | undefined): V | null => (v?.k === 'cls' ? { k: 'inst', c: v.c, a: [] } : (v ?? null))

/** What the functions passed to a library are given. */
export function hintsOf(v: V, n: string, second: () => V | null, t: Tools, ts: (V | null)[] = [], want: Want = {}, first: () => V | null = () => null): Want[] {
  if (v.k === 'lib') {
    const [a = null] = v.a
    if (v.n === 'Array' || v.n === 'Set') return n === 'reduce' || n === 'reduceRight' ? [{ ps: [second(), a, lib('number')] }] : n === 'sort' || n === 'toSorted' ? [{ ps: [a, a] }] : [{ ps: [a, lib('number'), v], v: a }, { v: a }]
    if (v.n === 'Map') return n === 'forEach' ? [{ ps: [v.a[1] ?? null, a] }] : n === 'set' ? [{}, { v: v.a[1] ?? null }] : []
    if (v.n === 'Promise') return [{ ps: [unwrapped(a)] }]
    if (v.n === 'Store') return [{ ps: [a] }, { ps: [a] }]
    if (v.n === 'Create') return [{ ps: [null, lib('Getter', a), v], v: a }]
    return []
  }
  if (v.k !== 'ext') return []
  const name = n || v.n
  if (/^(create|createStore|createWithEqualityFn)$/.test(name) && /zustand/.test(v.from ?? '')) {
    const state = ts[0] ?? null
    if (state) return [{ ps: [null, lib('Getter', state)], v: state }]
    const f = first()
    return [{ ps: [null, lib('Getter', f?.k === 'fn' ? t.call(f) : null)] }]
  }
  if (/^(useCallback|useMemo|memo|forwardRef|useReducer|startTransition|cache|observer|useDeferredValue)$/.test(name)) return [name === 'useReducer' ? {} : name === 'forwardRef' ? { ps: [ts[1] ?? null, lib('Ref', ts[0] ?? null)] } : name === 'memo' ? { ps: [ts[0] ?? null] } : want]
  if (name === 'useState') return [{ v: ts[0] ?? null }]
  if (/^(from)$/.test(name)) return [{}, { ps: [t.elem(first()), lib('number')] }]
  if (/^(map|filter)$/.test(name)) return [{ ps: [t.elem(second())] }]
  // a wrapper hands on what it was asked for: devtools(persist((set, get) => ...))
  return want.ps ? [want] : []
}

const ROUTER = /^(Router|express|Hono|OpenAPIHono|fastify|Fastify|Koa|KoaRouter|APIRouter|FastAPI|Flask|Blueprint|Quart|Sanic|Starlette|Elysia|polka|restify|createServer|Typer|Celery)$/

/** Calls something a library exports, or a global. */
export function extCall(v: Extract<V, { k: 'ext' }>, args: (V | null)[], ts: (V | null)[], node: object, t: Tools & { names: (string | null)[]; text: (e: X) => string | null }): V | null {
  const [a = null] = args, got = (f: V | null | undefined, ...x: (V | null)[]) => (f && (f.k === 'fn' || f.k === 'sig') ? t.call(f, ...x) : null)
  const named = (n: string) => { const i = t.names.indexOf(n); return i >= 0 ? (args[i] ?? null) : null }
  if (ROUTER.test(v.n)) {
    const e = node as Extract<X, { k: 'call' }>
    const i = e.names?.findIndex((n) => n === 'prefix' || n === 'url_prefix') ?? -1, p = i >= 0 ? t.text(e.args[i]) : null
    if (p) prefixes.set(node, p)
    return { k: 'lib', n: 'Router', a: [], id: node }
  }
  switch (v.n) {
    // React
    case 'useState':
      return tup(ts[0] ?? (a?.k === 'fn' ? got(a) : a), lib('Setter'))
    case 'useReducer':
      return tup(args[1] ?? got(a), lib('Dispatch'))
    case 'useRef':
    case 'createRef':
      return lib('Ref', ts[0] ?? a)
    case 'useMemo':
      return ts[0] ?? got(a)
    case 'useCallback':
    case 'useEffectEvent':
    case 'memo':
    case 'cache':
    case 'observer':
    case 'forwardRef':
      return a
    case 'createContext':
      return lib('Context', ts[0] ?? a)
    case 'useContext':
    case 'use':
      return a?.k === 'lib' && a.n === 'Context' ? (a.a[0] ?? null) : unwrapped(a)
    case 'lazy':
    case 'dynamic': {
      const m = unwrapped(got(a))
      return m ? (m.k === 'fn' ? m : t.at(m, 'default')) : null
    }
    case 'useQuery':
    case 'useSuspenseQuery': {
      const f = a?.k === 'obj' ? t.at(a, 'queryFn') : null
      return lib('Query', ts[0] ?? unwrapped(got(f)))
    }
    case 'create':
    case 'createStore':
    case 'createWithEqualityFn':
      if (!/zustand/.test(v.from ?? '')) return null
      return !args.length ? lib('Create', ts[0] ?? null) : lib('Store', ts[0] ?? got(a))
    // the language
    case 'Map':
    case 'WeakMap': {
      const x = t.elem(a)
      return lib('Map', ts[0] ?? (x?.k === 'tup' ? (x.a[0] ?? null) : null), ts[1] ?? (x?.k === 'tup' ? (x.a[1] ?? null) : null))
    }
    case 'Set':
    case 'WeakSet':
      return lib('Set', ts[0] ?? t.elem(a))
    case 'Array':
      return lib('Array', ts[0] ?? null)
    case 'from':
      return lib('Array', args[1] ? got(args[1], t.elem(a), lib('number')) : t.elem(a))
    case 'values':
      return a?.k === 'obj' ? lib('Array', t.either([...a.o.vals.keys()].slice(0, 8).map((k) => t.at(a, k)))) : a?.k === 'lib' ? lib('Array', a.n === 'Map' ? (a.a[1] ?? null) : null) : null
    case 'entries':
      return lib('Array', tup(lib('string'), a?.k === 'lib' && a.n === 'Map' ? (a.a[1] ?? null) : a?.k === 'obj' ? t.either([...a.o.vals.keys()].slice(0, 8).map((k) => t.at(a, k))) : null))
    case 'keys':
      return lib('Array', lib('string'))
    case 'assign':
    case 'freeze':
    case 'seal':
    case 'structuredClone':
    case 'deepcopy':
    case 'copy':
    case 'replace':
      return a
    case 'all':
    case 'allSettled':
      if (v.from !== 'Promise') return null
      return lib('Promise', a?.k === 'tup' ? tup(...a.a.map(unwrapped)) : lib('Array', unwrapped(t.elem(a))))
    case 'race':
    case 'any':
      return v.from === 'Promise' ? lib('Promise', unwrapped(t.elem(a))) : lib('boolean')
    case 'resolve':
      return v.from === 'Promise' ? lib('Promise', unwrapped(a)) : null
    case 'Promise':
      return lib('Promise', ts[0] ?? null)
    case 'String':
    case 'str':
    case 'stringify':
      return lib('string')
    case 'Number':
    case 'len':
    case 'int':
    case 'float':
    case 'parseInt':
      return lib('number')
    // Python
    case 'list':
    case 'sorted':
    case 'reversed':
    case 'iter':
    case 'deque':
    case 'tuple':
      return lib('Array', t.elem(a))
    case 'set':
    case 'frozenset':
      return lib('Set', t.elem(a))
    case 'dict':
    case 'defaultdict':
    case 'OrderedDict':
      if (v.n === 'dict' && a?.k === 'lib' && a.n === 'Array' && a.a[0]?.k === 'tup') return lib('Map', a.a[0].a[0] ?? null, a.a[0].a[1] ?? null)
      return a?.k === 'lib' && a.n === 'Map' ? a : lib('Map', null, v.n === 'defaultdict' ? (a?.k === 'cls' ? made(a) : got(a)) : null)
    case 'next':
    case 'min':
    case 'max':
      return t.elem(a) ?? a
    case 'enumerate':
      return lib('Array', tup(lib('number'), t.elem(a)))
    case 'zip':
      return lib('Array', tup(...args.map(t.elem)))
    case 'map':
      return lib('Array', a ? t.call(a, t.elem(args[1] ?? null)) : null)
    case 'filter':
      return lib('Array', t.elem(args[1] ?? null))
    case 'type':
      return a?.k === 'inst' ? { k: 'cls', c: a.c } : null
    case 'cast':
      return made(a)
    case 'partial':
    case 'wraps':
    case 'lru_cache':
      return a
    case 'Depends':
    case 'Security':
      return a?.k === 'cls' ? made(a) : t.elem(got(a)) && a?.k === 'fn' && a.f.d.gen ? t.elem(got(a)) : unwrapped(got(a))
    case 'run':
    case 'create_task':
    case 'ensure_future':
    case 'wait_for':
    case 'shield':
    case 'run_until_complete':
    case 'to_thread':
      return v.n === 'to_thread' ? lib('Promise', got(a, ...args.slice(1))) : v.n === 'run' || v.n === 'run_until_complete' ? unwrapped(a) : a
    case 'gather':
      return lib('Promise', args.length === 1 ? lib('Array', unwrapped(a)) : tup(...args.map(unwrapped)))
    case 'getattr':
      return args[2] ?? null
    case 'Session':
    case 'AsyncSession':
      return lib('Session')
    case 'select':
      return lib('QuerySet', made(a))
    case 'field':
    case 'Field':
      return got(named('default_factory')) ?? (named('default_factory')?.k === 'cls' ? made(named('default_factory')) : null)
    default:
      // a wrapper around a function is taken for the function: debounce(save), withAuth(handler)
      return a?.k === 'fn' && args.length <= 3 ? a : null
  }
}
