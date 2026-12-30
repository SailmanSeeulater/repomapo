import { child, field, Src, type Node, type P } from './ir'
import { LONG, NOWHERE, some, type Cls, type Fld, type Fn, type Mod, type Param, type Pat, type Prop, type T, type X } from './mod-ir'

const TYPING = /^(Annotated|Optional|Union|List|Dict|Set|Tuple|Type|Callable|Sequence|Iterable|Mapping|Literal|list|dict|set|tuple|type)$/

export function readPy(path: string, src: Src, root: Node): Mod {
  const { str, at, span, text } = src
  let deep = 0, count = 0
  /** What the object is called in the method being read. */
  const selves: (string | null)[] = []
  /** Names made with TypeVar: they stand for any type. */
  const vars = new Set<string>([...text.matchAll(/^(\w+)\s*(?::[^=\n]+)?=\s*(?:\w+\.)?(?:TypeVar|ParamSpec)\(/gm)].map((m) => m[1]))
  const quoted = (n: Node) => str(n).replace(/^[a-zA-Z]*("""|'''|"|')/, '').replace(/("""|'''|"|')$/, '')
  const ident = (n: Node): X => (selves.at(-1) && str(n) === selves.at(-1) ? { k: 'this' } : { k: 'name', n: str(n), p: at(n) })

  // ---------- types ----------
  const nothing: T = { k: 'lit', n: '' }
  const type = (n: Node): T => {
    switch (n.t) {
      case 'type':
      case 'parenthesized_expression':
        return n.k.length ? type(n.k[0]) : nothing
      case 'identifier':
        return { k: 'ref', path: [{ n: str(n), p: at(n) }], args: [] }
      case 'attribute':
      case 'member_type': {
        const o = type(field(n, 'object') ?? n.k[0]), a = field(n, 'attribute') ?? n.k.at(-1)!
        return o.k === 'ref' ? { ...o, path: [...o.path, { n: str(a), p: at(a) }] } : nothing
      }
      case 'subscript':
      case 'generic_type': {
        const base = type(field(n, 'value') ?? n.k[0])
        const args = n.t === 'subscript' ? n.k.slice(1).flatMap((x) => (x.t === 'tuple' ? x.k : [x])) : (child(n, 'type_parameter')?.k ?? [])
        if (base.k !== 'ref') return nothing
        const name = base.path.at(-1)!.n
        if (name === 'Literal') return { k: 'lit', n: 'string' }
        if (name === 'Annotated') return { k: 'with', t: args[0] ? type(args[0]) : nothing, es: args.slice(1).map((x) => expr(x.t === 'type' && x.k[0] ? x.k[0] : x)) }
        if (name === 'Callable') {
          const list = args[0]?.t === 'type' ? args[0].k[0] : args[0]
          return { k: 'fn', tps: [], ps: (list?.t === 'list' ? list.k : []).map((x) => ({ pat: { k: 'arr', es: [], rest: null }, t: type(x), e: null })), ret: args[1] ? type(args[1]) : null }
        }
        // tuple[X, ...] is a list of X
        if (/^[tT]uple$/.test(name) && args.length === 2 && /^\.\.\.$/.test(str(args[1]))) return { k: 'ref', path: [{ n: 'list', p: NOWHERE }], args: [type(args[0])] }
        return { ...base, args: args.map(type) }
      }
      case 'binary_operator':
      case 'union_type':
        return { k: 'or', of: n.k.map(type).flatMap((t) => (t.k === 'or' ? t.of : [t])) }
      case 'string':
      case 'concatenated_string':
        return worded(quoted(n), at(n), str(n).length - quoted(n).length > 1 ? str(n).indexOf(quoted(n)) : 1)
      default:
        return nothing
    }
  }
  /** A type inside quotes: "User", "list[User] | None". */
  const worded = (s: string, p: P, off: number): T => {
    let i = 0
    const space = () => { while (/\s/.test(s[i] ?? '')) i++ }
    const one = (): T => {
      space()
      const path: { n: string; p: P }[] = []
      for (;;) {
        const m = /^\w+/.exec(s.slice(i))
        if (!m) break
        path.push({ n: m[0], p: [p[0], p[1] + off + i, m[0].length] })
        i += m[0].length
        if (s[i] !== '.') break
        i++
      }
      if (!path.length) {
        i++
        return nothing
      }
      const args: T[] = []
      if (s[i] === '[') {
        i++
        while (i < s.length && s[i] !== ']') {
          args.push(any())
          space()
          if (s[i] === ',') i++
        }
        i++
      }
      return path[0].n === 'None' ? nothing : { k: 'ref', path, args }
    }
    const any = (): T => {
      const of = [one()]
      for (space(); s[i] === '|'; space()) {
        i++
        of.push(one())
      }
      return of.length > 1 ? { k: 'or', of } : of[0]
    }
    return s.includes('\n') ? nothing : any()
  }
  const used = (t: T | null, out: Set<string>): void => {
    if (!t) return
    if (t.k === 'ref') {
      if (t.path.length === 1 && vars.has(t.path[0].n)) out.add(t.path[0].n)
      t.args.forEach((a) => used(a, out))
    } else if (t.k === 'or' || t.k === 'tup') t.of.forEach((a) => used(a, out))
    else if (t.k === 'with') used(t.t, out)
    else if (t.k === 'fn') {
      t.ps.forEach((p) => used(p.t, out))
      used(t.ret, out)
    }
  }

  // ---------- patterns ----------
  const pat = (n: Node): Pat => {
    switch (n.t) {
      case 'identifier':
        return selves.at(-1) === str(n) ? { k: 'ex', e: some([]) } : { k: 'id', n: str(n), p: at(n) }
      case 'pattern_list':
      case 'tuple_pattern':
      case 'list_pattern':
      case 'expression_list':
      case 'tuple': {
        const star = n.k.findIndex((x) => x.t === 'list_splat_pattern')
        return { k: 'arr', es: (star < 0 ? n.k : n.k.slice(0, star)).map(pat), rest: star >= 0 && n.k[star].k[0] ? pat(n.k[star].k[0]) : null }
      }
      case 'as_pattern_target':
      case 'parenthesized_expression':
        return n.k[0] ? pat(n.k[0]) : { k: 'ex', e: some([]) }
      default:
        return { k: 'ex', e: expr(n) }
    }
  }
  const params = (n: Node | undefined): Param[] =>
    (n?.k ?? []).flatMap((p): Param[] => {
      const splat = (x: Node | undefined): [Node | undefined, boolean, boolean] => (x && /_splat(_pattern)?$/.test(x.t) ? [x.k[0], x.t.startsWith('list'), x.t.startsWith('dict')] : [x, false, false])
      const id = (x: Node | undefined): Pat => (x?.t === 'identifier' ? { k: 'id', n: str(x), p: at(x) } : x ? pat(x) : { k: 'ex', e: some([]) })
      if (p.t === 'identifier') return [{ pat: id(p), t: null, e: null }]
      if (p.t === 'default_parameter') return [{ pat: id(field(p, 'name')), t: null, e: expr(field(p, 'value')!) }]
      if (p.t === 'typed_default_parameter') return [{ pat: id(field(p, 'name')), t: type(field(p, 'type')!), e: expr(field(p, 'value')!) }]
      if (p.t === 'typed_parameter') {
        const [x, rest, more] = splat(p.k[0]), t = type(field(p, 'type')!)
        return [{ pat: id(x), t: more ? { k: 'ref', path: [{ n: 'dict', p: NOWHERE }], args: [{ k: 'lit', n: 'string' }, t] } : t, e: null, rest }]
      }
      if (/_splat_pattern$/.test(p.t)) {
        const [x, rest] = splat(p)
        return x ? [{ pat: id(x), t: null, e: null, rest }] : []
      }
      return []
    })

  // ---------- functions ----------
  const lines = (n: Node) => { const b = span(n); return b[2] - b[0] + 1 }
  const fun = (n: Node, whole: Node, notes: X[], cls: string | null): Fn => {
    const name = field(n, 'name')!, words = notes.map((x) => (x.k === 'call' ? x.f : x)).map((x) => (x.k === 'name' || x.k === 'get' ? x.n : ''))
    const own = !!cls || deep === 0 || lines(n) >= LONG
    if (own) count++
    const still = words.includes('staticmethod'), made = cls != null && str(name) === '__init__'
    const list = field(n, 'parameters'), first = list?.k[0]
    const self = cls != null && !still && !!first
    const ps = params(list), ret = field(n, 'return_type')
    if (own) deep++
    if (cls != null) selves.push(self ? (first!.t === 'identifier' ? str(first!) : str(first!.k[0] ?? first!)) : null)
    else if (ps.some((p) => p.pat.k === 'id' && p.pat.n === selves.at(-1))) selves.push(null)
    else selves.push(selves.at(-1) ?? null)
    const code = field(n, 'body')?.k.map(expr) ?? []
    selves.pop()
    if (own) deep--
    const t = ret ? type(ret) : null, tps = new Set<string>(field(n, 'type_parameters')?.k.map((x) => str(x).split(':')[0].trim()))
    ps.forEach((p) => used(p.t, tps))
    used(t, tps)
    return {
      n: made ? cls : str(name), p: at(name), body: span(whole), own,
      kind: made ? 'constructor' : cls == null ? 'function' : words.some((w) => /^(property|cached_property|hybrid_property)$/.test(w)) ? 'getter' : words.includes('setter') ? 'setter' : 'method',
      tps: [...tps], ps, ret: t, code, gives: null, async: /^async\b/.test(text.slice(n.s, n.s + 6)), gen: gives(field(n, 'body')),
      still: still || words.includes('classmethod') || (cls != null && /^__(new|init_subclass|class_getitem)__$/.test(str(name))), self, notes,
      bare: words.includes('overload'),
    }
  }
  const gives = (n: Node | undefined): boolean => !!n && n.k.some((x) => x.t === 'yield' || (!/^(function_definition|class_definition|lambda)$/.test(x.t) && gives(x)))

  // ---------- code ----------
  const many = (n: Node): X => some(n.k.map(expr))
  const block = (n: Node | undefined): X[] => n?.k.map(expr) ?? []
  const each = (n: Node): X => ({ k: 'var', pat: pat(field(n, 'left')!), t: null, e: { k: 'elem', e: expr(field(n, 'right')!) }, body: span(field(n, 'left')!) })
  const made = (n: Node, out: (b: Node) => X): X => {
    const es = n.k.slice(1).map((x) => (x.t === 'for_in_clause' ? each(x) : many(x)))
    const o = out(field(n, 'body') ?? n.k[0])
    return { k: 'block', es: [...es, o], out: o }
  }
  const call = (n: Node): X => {
    const f = field(n, 'function')!, list = field(n, 'arguments')
    if (f.t === 'identifier' && str(f) === 'super' && selves.at(-1)) return { k: 'super', p: at(f) }
    if (list?.t === 'generator_expression') return { k: 'call', f: expr(f), args: [expr(list)], ts: [] }
    const args: X[] = [], names: (string | null)[] = []
    for (const a of list?.k ?? []) {
      if (a.t === 'keyword_argument') {
        args.push(expr(field(a, 'value')!))
        names.push(str(field(a, 'name')!))
      } else {
        args.push(a.t === 'dictionary_splat' && a.k[0] ? expr(a.k[0]) : expr(a))
        names.push(a.t === 'dictionary_splat' ? '' : null)
      }
    }
    return { k: 'call', f: expr(f), args, ts: [], names: names.some((x) => x != null) ? names : undefined }
  }

  function expr(n: Node): X {
    switch (n.t) {
      case 'identifier':
        return ident(n)
      case 'string':
      case 'concatenated_string': {
        const inner = (n.t === 'string' ? [n] : n.k).flatMap((s) => s.k.filter((x) => x.t === 'interpolation')).flatMap((x) => x.k.filter((y) => y.t !== 'format_specifier' && y.t !== 'type_conversion').map(expr))
        const lit: X = { k: 'lit', n: 'string', v: inner.length || n.t !== 'string' ? undefined : quoted(n) }
        return inner.length ? { k: 'all', es: [...inner, lit], out: [lit] } : lit
      }
      case 'integer':
      case 'float':
        return { k: 'lit', n: 'number' }
      case 'true':
      case 'false':
        return { k: 'lit', n: 'boolean' }
      case 'none':
      case 'ellipsis':
        return { k: 'lit', n: '' }
      case 'attribute': {
        const a = field(n, 'attribute')!
        return { k: 'get', o: expr(field(n, 'object')!), n: str(a) === '__init__' ? '<init>' : str(a), p: at(a) }
      }
      case 'subscript': {
        const is = n.k.slice(1).map(expr)
        return { k: 'at', o: expr(field(n, 'value')!), i: is.length === 1 ? is[0] : some(is) }
      }
      case 'call':
        return call(n)
      case 'lambda': {
        const f: Fn = { n: '', p: at(n), body: span(n), kind: 'function', own: false, tps: [], ps: params(field(n, 'parameters')), ret: null, code: [], gives: expr(field(n, 'body')!), arrow: true, notes: [] }
        return { k: 'fn', d: f }
      }
      case 'function_definition':
        return { k: 'fn', d: fun(n, n, [], null) }
      case 'class_definition':
        return { k: 'cls', d: cls(n, n, []) }
      case 'decorated_definition': {
        const notes = n.k.filter((x) => x.t === 'decorator').map((x) => expr(x.k[0])), d = field(n, 'definition')!
        return d.t === 'class_definition' ? { k: 'cls', d: cls(d, n, notes) } : { k: 'fn', d: fun(d, n, notes, null) }
      }
      case 'assignment': {
        const l = field(n, 'left')!, r = field(n, 'right'), t = field(n, 'type')
        // Thing = Annotated[...]: another name for a type
        const base = r?.t === 'subscript' ? field(r, 'value') : null
        if (l.t === 'identifier' && ((base && TYPING.test(str(base).split('.').at(-1)!)) || (t && str(t) === 'TypeAlias' && r))) return { k: 'alias', n: str(l), p: at(l), body: span(n), tps: [], t: type(r!) }
        const e = r ? expr(r) : null
        if (l.t === 'attribute' || l.t === 'subscript') {
          const to = expr(l)
          return e ? { k: 'set', to, e: t ? { k: 'as', e, t: type(t) } : e } : t ? some([{ k: 'type', t: type(t) }]) : some([])
        }
        return { k: 'var', pat: pat(l), t: t ? type(t) : null, e, body: span(n) }
      }
      case 'type_alias_statement': {
        const [l, r] = n.k.map((x) => (x.t === 'type' ? x.k[0] : x))
        return l?.t === 'identifier' && r ? { k: 'alias', n: str(l), p: at(l), body: span(n), tps: [], t: type(r) } : some([])
      }
      case 'named_expression': {
        const e = expr(field(n, 'value')!), name = field(n, 'name')!
        return { k: 'all', es: [{ k: 'var', pat: pat(name), t: null, e, body: span(n) }], out: [e] }
      }
      case 'for_statement':
        return some([each(n), ...block(field(n, 'body')), ...n.k.filter((x) => x.f === 'alternative').map(expr)])
      case 'as_pattern': {
        // with open(x) as f, except Error as e
        const [e, to] = n.k
        const target = to?.t === 'as_pattern_target' ? to : null
        return target ? { k: 'var', pat: pat(target), t: null, e: { k: 'enter', e: expr(e) }, body: span(n) } : many(n)
      }
      case 'list_comprehension':
      case 'set_comprehension':
      case 'generator_expression':
        return made(n, (b) => ({ k: 'arr', es: [expr(b)] }))
      case 'dictionary_comprehension':
        return made(n, (b) => ({ k: 'call', f: { k: 'name', n: 'dict', p: NOWHERE }, args: [{ k: 'arr', es: [{ k: 'arr', es: b.k.map(expr), tup: true }] }], ts: [] }))
      case 'list':
      case 'set':
        return { k: 'arr', es: n.k.map(expr) }
      case 'tuple':
      case 'expression_list':
        return { k: 'arr', es: n.k.map(expr), tup: true }
      case 'dictionary':
        return {
          k: 'obj',
          ps: n.k.flatMap((x): Prop[] => {
            const key = field(x, 'key'), v = field(x, 'value')
            if (x.t !== 'pair' || !key || !v) return x.k[0] ? [{ n: null, p: at(x), e: expr(x.k[0]) }] : []
            return key.t === 'string' && !key.k.some((y) => y.t === 'interpolation') ? [{ n: quoted(key), p: at(key), e: expr(v) }] : [{ n: '', p: at(key), e: { k: 'all', es: [expr(key), expr(v)], out: [] } }]
          }),
        }
      case 'list_splat':
        return n.k[0] ? { k: 'elem', e: expr(n.k[0]) } : some([])
      case 'await':
        return n.k[0] ? { k: 'wait', e: expr(n.k[0]) } : some([])
      case 'conditional_expression': {
        const [a, c, b] = n.k.map(expr)
        return b ? { k: 'all', es: [c, a, b], out: [a, b] } : many(n)
      }
      case 'boolean_operator': {
        const a = expr(field(n, 'left')!), b = expr(field(n, 'right')!)
        return { k: 'all', es: [a, b], out: /^or\b/.test(text.slice(field(n, 'left')!.e, field(n, 'right')!.s).trim()) ? [a, b] : [b] }
      }
      case 'binary_operator': {
        const a = expr(field(n, 'left')!), b = expr(field(n, 'right')!)
        return { k: 'all', es: [a, b], out: [a] }
      }
      case 'comparison_operator':
      case 'not_operator': {
        const is: X = { k: 'lit', n: 'boolean' }
        return { k: 'all', es: [...n.k.map(expr), is], out: [is] }
      }
      case 'parenthesized_expression':
      case 'expression_statement':
      case 'type':
        return n.k.length === 1 ? expr(n.k[0]) : many(n)
      case 'return_statement':
        return { k: 'ret', e: n.k[0] ? expr(n.k[0]) : null }
      case 'yield':
        return { k: 'ret', e: n.k[0] ? (/^yield\s+from\b/.test(str(n)) ? { k: 'elem', e: expr(n.k[0]) } : expr(n.k[0])) : null, give: true }
      case 'if_statement': {
        const c = field(n, 'condition')
        const body = many(n)
        if (c && /^__name__\s*==/.test(str(c)) && body.k === 'all') for (const e of (body.es[1] as { es?: X[] }).es ?? [body.es[1]]) if (e?.k === 'call') e.main = true
        return body
      }
      case 'import_statement':
        return some(n.k.map((x): X => {
          const name = x.t === 'aliased_import' ? field(x, 'name')! : x, as = x.t === 'aliased_import' ? field(x, 'alias')! : null
          // `import a.b` gives the name a
          return { k: 'imp', from: as ? str(name) : str(name).split('.')[0], n: '*', as: as ? str(as) : str(name).split('.')[0], p: at(name) }
        }))
      case 'import_from_statement': {
        const from = field(n, 'module_name')!, name = str(from).replace(/\s+/g, '')
        if (child(n, 'wildcard_import')) return { k: 'imp', from: name, n: '*', as: '', p: at(from), all: true }
        return some(n.k.filter((x) => x.f === 'name').map((x): X => {
          const a = x.t === 'aliased_import' ? field(x, 'name')! : x, b = x.t === 'aliased_import' ? field(x, 'alias')! : x
          return { k: 'imp', from: name, n: str(a), as: str(b), p: at(a) }
        }))
      }
      case 'future_import_statement':
      case 'global_statement':
      case 'nonlocal_statement':
      case 'pass_statement':
      case 'break_statement':
      case 'continue_statement':
        return some([])
      case 'keyword_argument':
        return expr(field(n, 'value')!)
      default:
        return many(n)
    }
  }

  // ---------- classes ----------
  function cls(n: Node, whole: Node, notes: X[]): Cls {
    const name = field(n, 'name')!
    const d: Cls = { n: str(name), p: at(name), body: span(whole), kind: 'class', tps: field(n, 'type_parameters')?.k.map((x) => str(x).split(':')[0].trim()) ?? [], supers: [], impls: [], flds: [], funs: [], code: [], notes }
    selves.push(null)
    for (const b of field(n, 'superclasses')?.k ?? []) {
      if (b.t === 'keyword_argument') {
        d.code.push(expr(field(b, 'value')!))
        continue
      }
      const t = b.t === 'subscript' ? type(b) : null, e = expr(b.t === 'subscript' ? field(b, 'value')! : b)
      const word = e.k === 'name' || e.k === 'get' ? e.n : ''
      if (/^(Enum|IntEnum|StrEnum|Flag|IntFlag|TextChoices|IntegerChoices)$/.test(word)) d.kind = 'enum'
      if (word === 'Protocol') d.kind = 'interface'
      if (t?.k === 'ref') for (const a of t.args) {
        const tv = new Set<string>()
        used(a, tv)
        for (const v of tv) if (!d.tps.includes(v)) d.tps.push(v)
      }
      d.supers.push({ e, args: t?.k === 'ref' ? t.args : [] })
    }
    const read = (m: Node) => {
      const inner = m.t === 'expression_statement' ? m.k[0] : m
      if (m.t === 'function_definition') d.funs.push(fun(m, m, [], d.n))
      else if (m.t === 'decorated_definition' && field(m, 'definition')?.t === 'function_definition') d.funs.push(fun(field(m, 'definition')!, m, m.k.filter((x) => x.t === 'decorator').map((x) => expr(x.k[0])), d.n))
      else if (inner?.t === 'assignment' && field(inner, 'left')!.t === 'identifier') {
        const l = field(inner, 'left')!, t = field(inner, 'type'), r = field(inner, 'right')
        d.flds.push({ n: str(l), p: at(l), body: span(m), t: t ? type(t) : null, e: r ? expr(r) : null, still: true, notes: [] })
      } else if (m.t === 'if_statement') m.k.flatMap((x) => (x.t === 'block' ? x.k : x.k.filter((y) => y.t === 'block').flatMap((y) => y.k))).forEach(read)
      else d.code.push(expr(m))
    }
    field(n, 'body')?.k.forEach(read)
    selves.pop()
    // self.x = ... in its methods
    const known = new Set([...d.flds.map((f) => f.n), ...d.funs.map((f) => f.n)])
    for (const f of [...d.funs].sort((a, b) => Number(b.kind === 'constructor') - Number(a.kind === 'constructor')))
      for (const s of sets(f.code)) {
        const had = d.flds.find((x) => x.n === s.n && x.within && x.e?.k === 'lit' && !x.e.n)
        // self.x = None first, and the real thing later
        if (had && had.within) Object.assign(had, { e: s.e, within: f })
        if (known.has(s.n)) continue
        known.add(s.n)
        d.flds.push({ ...s, within: f })
      }
    return d
  }
  const sets = (es: X[], out: Fld[] = []): Fld[] => {
    for (const e of es) {
      if (e.k === 'set' && e.to.k === 'get' && e.to.o.k === 'this') out.push({ n: e.to.n, p: e.to.p, body: [e.to.p[0], e.to.p[1], e.to.p[0], e.to.p[1] + e.to.p[2]], t: null, e: e.e, notes: [] })
      if (e.k === 'all' || e.k === 'block') sets(e.es, out)
    }
    return out
  }

  const code = (root.t === 'ERROR' ? [root] : root.k).map(expr)
  return { path, lang: 'python', code, count }
}
