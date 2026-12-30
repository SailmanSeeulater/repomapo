import { child, field, Src, type Node, type P } from './ir'
import { LONG, NOWHERE, some, type Cls, type Fld, type Fn, type Mod, type Param, type Pat, type Prop, type T, type X } from './mod-ir'

/** Functions that take a function and give back a value, not a function. */
const EATS = new Set('map filter reduce reduceRight find findIndex findLast forEach some every sort toSorted flatMap then catch finally from useMemo useState useRef useReducer useEffect useLayoutEffect useSyncExternalStore fromEntries replace replaceAll setTimeout setInterval requestAnimationFrame addEventListener describe it test Promise Array Proxy computed transaction'.split(' '))
const VERBS = /^(get|post|put|patch|delete|del|all|options|head)$/
const TYPE = new Set(['type_identifier', 'nested_type_identifier', 'generic_type', 'array_type', 'tuple_type', 'union_type', 'intersection_type', 'object_type', 'function_type', 'constructor_type', 'type_query', 'lookup_type', 'literal_type', 'parenthesized_type', 'readonly_type', 'index_type_query', 'conditional_type', 'predefined_type', 'template_literal_type', 'type_predicate', 'type_predicate_annotation', 'optional_type', 'rest_type', 'this_type', 'infer_type', 'existential_type', 'asserts', 'asserts_annotation'])

export function readTs(path: string, src: Src, root: Node): Mod {
  const { str, at, span, text } = src
  let deep = 0, count = 0
  const has = (n: Node, word: string, until?: Node) => new RegExp(`(^|\\s)${word}\\b`).test(text.slice(n.s, until ? until.s : n.s + 200))
  const unquote = (n: Node) => str(n).replace(/^['"`]|['"`]$/g, '')

  // ---------- types ----------
  const ref = (n: string, ...args: T[]): T => ({ k: 'ref', path: [{ n, p: NOWHERE }], args })
  const type = (n: Node): T => {
    switch (n.t) {
      case 'type_annotation':
      case 'parenthesized_type':
      case 'readonly_type':
      case 'optional_type':
      case 'infer_type':
        return n.k.length ? type(n.k[0]) : { k: 'lit', n: '' }
      case 'type_identifier':
      case 'identifier':
        return { k: 'ref', path: [{ n: str(n), p: at(n) }], args: [] }
      case 'nested_type_identifier':
      case 'nested_identifier':
      case 'member_expression':
        return { k: 'ref', path: n.k.flatMap((x) => { const t = type(x); return t.k === 'ref' ? t.path : [] }), args: [] }
      case 'property_identifier':
        return { k: 'ref', path: [{ n: str(n), p: at(n) }], args: [] }
      case 'generic_type': {
        const t = type(field(n, 'name') ?? n.k[0])
        return t.k === 'ref' ? { ...t, args: targs(n) } : t
      }
      case 'array_type':
        return ref('Array', type(n.k[0]))
      case 'rest_type':
        return { k: 'at', o: type(n.k[0]), n: null }
      case 'tuple_type':
        return { k: 'tup', of: n.k.map((x) => (/_parameter$/.test(x.t) ? type(field(x, 'type') ?? x) : type(x))) }
      case 'union_type':
      case 'intersection_type':
        return { k: 'or', of: n.k.map(type).flatMap((t) => (t.k === 'or' ? t.of : [t])) }
      case 'object_type':
        return { k: 'shape', d: members({ n: '', p: at(n), body: span(n), kind: 'interface', tps: [], supers: [], impls: [], flds: [], funs: [], code: [], notes: [] }, n) }
      case 'function_type':
      case 'constructor_type': {
        const ret = field(n, 'return_type') ?? field(n, 'type')
        return { k: 'fn', tps: tps(n), ps: params(field(n, 'parameters')), ret: ret ? type(ret) : null }
      }
      case 'type_query':
        return n.k.length ? { k: 'typeof', e: expr(n.k[0]) } : { k: 'lit', n: '' }
      case 'lookup_type': {
        const i = n.k[1], s = i && child(i, 'string')
        return { k: 'at', o: type(n.k[0]), n: s ? unquote(s) : null }
      }
      case 'conditional_type':
        return { k: 'or', of: ['consequence', 'alternative'].flatMap((f) => { const x = field(n, f); return x ? [type(x)] : [] }) }
      case 'literal_type':
        return { k: 'lit', n: n.k[0]?.t === 'string' ? 'string' : /^(null|undefined)$/.test(str(n)) ? '' : n.k[0]?.t === 'number' ? 'number' : 'boolean' }
      case 'template_literal_type':
        return { k: 'lit', n: 'string' }
      case 'type_predicate':
      case 'type_predicate_annotation':
        return { k: 'lit', n: 'boolean' }
      case 'predefined_type':
        return { k: 'lit', n: /^(string|number|boolean)$/.test(str(n)) ? str(n) : '' }
      default:
        return { k: 'lit', n: '' }
    }
  }
  const targs = (n: Node): T[] => (field(n, 'type_arguments') ?? child(n, 'type_arguments'))?.k.map(type) ?? []
  const tps = (n: Node): string[] => (field(n, 'type_parameters') ?? child(n, 'type_parameters'))?.k.map((p) => str(field(p, 'name') ?? p.k[0] ?? p)) ?? []
  /** What the type parameters extend: names used, nothing more. */
  const bounds = (n: Node): X[] => (field(n, 'type_parameters') ?? child(n, 'type_parameters'))?.k.flatMap((p) => p.k.slice(1).flatMap((c) => c.k.filter((x) => TYPE.has(x.t)).map((x): X => ({ k: 'type', t: type(x) })))) ?? []

  // ---------- patterns ----------
  const pat = (n: Node): Pat => {
    switch (n.t) {
      case 'identifier':
      case 'shorthand_property_identifier_pattern':
        return { k: 'id', n: str(n), p: at(n) }
      case 'object_pattern': {
        const ps: { n: string; p: P; v: Pat }[] = []
        let rest: Pat | null = null
        for (const x of n.k) {
          if (x.t === 'shorthand_property_identifier_pattern') ps.push({ n: str(x), p: at(x), v: pat(x) })
          else if (x.t === 'pair_pattern') {
            const key = field(x, 'key')!, v = field(x, 'value')!
            ps.push({ n: unquote(key), p: at(key), v: pat(v) })
          } else if (x.t === 'object_assignment_pattern') {
            const l = field(x, 'left')!, e = field(x, 'right')!
            ps.push({ n: str(l), p: at(l), v: { k: 'or', v: pat(l), e: expr(e) } })
          } else if (x.t === 'rest_pattern' && x.k[0]) rest = pat(x.k[0])
        }
        return { k: 'obj', ps, rest }
      }
      case 'array_pattern': {
        const es: (Pat | null)[] = []
        let rest: Pat | null = null, from = n.s + 1
        for (const x of n.k) {
          // the commas are not in the tree, and an empty place still counts
          const skipped = (text.slice(from, x.s).match(/,/g)?.length ?? 0) - (es.length ? 1 : 0)
          for (let i = 0; i < skipped; i++) es.push(null)
          if (x.t === 'rest_pattern' && x.k[0]) rest = pat(x.k[0])
          else es.push(pat(x))
          from = x.e
        }
        return { k: 'arr', es, rest }
      }
      case 'assignment_pattern':
        return { k: 'or', v: pat(field(n, 'left')!), e: expr(field(n, 'right')!) }
      case 'rest_pattern':
        return n.k[0] ? pat(n.k[0]) : { k: 'arr', es: [], rest: null }
      default:
        return { k: 'ex', e: expr(n) }
    }
  }
  const params = (n: Node | undefined): Param[] =>
    (n?.k ?? []).flatMap((p): Param[] => {
      if (p.t !== 'required_parameter' && p.t !== 'optional_parameter') return p.t === 'decorator' ? [] : [{ pat: pat(p), t: null, e: null, rest: p.t === 'rest_pattern' }]
      const x = field(p, 'pattern') ?? field(p, 'name'), t = field(p, 'type'), e = field(p, 'value')
      if (!x || x.t === 'this') return []
      return [{ pat: pat(x), t: t ? type(t) : null, e: e ? expr(e) : null, rest: x.t === 'rest_pattern' }]
    })

  // ---------- functions ----------
  const lines = (n: Node) => { const b = span(n); return b[2] - b[0] + 1 }
  /** `name` is where the function gets its name from: its own, or the constant it is put in. */
  const fun = (n: Node, name: { n: string; p: P } | null, whole: Node = n, kind: Fn['kind'] = 'function', force = false): Fn => {
    const own = !!name && (force || deep === 0 || lines(n) >= LONG)
    if (own) {
      deep++
      count++
    }
    const body = field(n, 'body'), ret = field(n, 'return_type'), one = field(n, 'parameter')
    const block = body?.t === 'statement_block'
    const f: Fn = {
      n: name?.n ?? '', p: name?.p ?? at(n), body: span(whole), kind, own, tps: tps(n),
      ps: one ? [{ pat: pat(one), t: null, e: null }] : params(field(n, 'parameters')),
      ret: ret ? type(ret) : null, notes: [],
      code: [...bounds(n), ...(block ? body!.k.map(expr) : [])],
      gives: body && !block ? expr(body) : null,
      async: has(n, 'async', field(n, 'parameters') ?? one), gen: /^generator/.test(n.t) || /^[^(]*\*/.test(text.slice(n.s, (field(n, 'name') ?? field(n, 'parameters') ?? n).s)),
      arrow: n.t === 'arrow_function', bare: !body,
    }
    if (own) deep--
    return f
  }
  /** The function that a constant stands for: written out, or handed to something that wraps it (`memo`, `useCallback`, `create`). */
  const inner = (n: Node | undefined): Node | null => {
    if (!n) return null
    if (n.t === 'arrow_function' || n.t === 'function_expression' || n.t === 'generator_function') return n
    if (n.t === 'parenthesized_expression' || n.t === 'as_expression' || n.t === 'satisfies_expression' || n.t === 'non_null_expression') return inner(n.k[0])
    if (n.t !== 'call_expression') return null
    const f = field(n, 'function')!, called = f.t === 'member_expression' ? str(field(f, 'property')!) : f.t === 'identifier' ? str(f) : f.t === 'call_expression' ? '' : null
    if (called == null || EATS.has(called)) return null
    for (const a of field(n, 'arguments')?.k ?? []) {
      const hit = /^(arrow_function|function_expression|call_expression|parenthesized_expression)$/.test(a.t) ? inner(a) : null
      if (hit) return hit
    }
    return f.t === 'call_expression' && called === '' ? inner(f) : null
  }
  /** Functions that have been given a name by what is around them. */
  const named = new Map<Node, { n: string; p: P; whole: Node; kind: Fn['kind']; force?: boolean; route?: Fn['route'] }>()

  // ---------- code ----------
  const many = (n: Node): X => some(n.k.map(expr))
  const stmts = (n: Node | undefined): X[] => (n ? (n.t === 'statement_block' ? n.k.map(expr) : [expr(n)]) : [])
  const declare = (n: Node, whole: Node): X => {
    const name = field(n, 'name')!, t = field(n, 'type'), v = field(n, 'value')
    const f = name.t === 'identifier' ? inner(v) : null
    if (f) named.set(f, { n: str(name), p: at(name), whole, kind: 'function' })
    return { k: 'var', pat: pat(name), t: t ? type(t) : null, e: v ? expr(v) : null, body: span(whole) }
  }
  const prop = (n: Node): Prop[] => {
    switch (n.t) {
      case 'pair': {
        const key = field(n, 'key')!, v = field(n, 'value')!
        const f = key.t === 'computed_property_name' ? null : inner(v)
        if (f) named.set(f, { n: unquote(key), p: at(key), whole: n, kind: 'method' })
        return [{ n: key.t === 'computed_property_name' ? '' : unquote(key), p: at(key), e: key.t === 'computed_property_name' ? some([many(key), expr(v)]) : expr(v) }]
      }
      case 'shorthand_property_identifier':
        return [{ n: str(n), p: at(n), e: { k: 'name', n: str(n), p: at(n) } }]
      case 'method_definition': {
        const key = field(n, 'name')!
        const f = fun(n, { n: unquote(key), p: at(key) }, n, has(n, 'get', key) ? 'getter' : has(n, 'set', key) ? 'setter' : 'method')
        return [{ n: unquote(key), p: at(key), e: { k: 'fn', d: f } }]
      }
      case 'spread_element':
        return [{ n: null, p: at(n), e: n.k[0] ? expr(n.k[0]) : some([]) }]
      default:
        return []
    }
  }
  const jsxName = (n: Node | undefined): X | null => (!n || (n.t === 'identifier' && /^[a-z]/.test(str(n))) || n.t === 'jsx_namespace_name' ? null : expr(n))
  const attrs = (n: Node): Prop[] =>
    n.k.flatMap((a): Prop[] => {
      if (a.t === 'jsx_expression') return [{ n: null, p: at(a), e: a.k[0] ? expr(a.k[0].t === 'spread_element' ? a.k[0].k[0] : a.k[0]) : some([]) }]
      if (a.t !== 'jsx_attribute') return []
      const [key, v] = a.k
      return [{ n: str(key), p: at(key), e: v ? expr(v) : { k: 'lit', n: 'boolean' } }]
    })
  const call = (n: Node): X => {
    const f = field(n, 'function')!, args = field(n, 'arguments')
    const list = args?.t === 'arguments' ? args.k : args ? [args] : []
    const first = list[0]
    if (first?.t === 'string' && (f.t === 'import' || (f.t === 'identifier' && str(f) === 'require'))) return { k: 'load', from: unquote(first), late: f.t === 'import' }
    // app.get('/users', (req, res) => ...): the function has no name, but it has an address
    if (f.t === 'member_expression' && list.length > 1) {
      const verb = str(field(f, 'property')!), on = field(f, 'object')!, last = list.at(-1)!
      const to = first.t === 'string' || first.t === 'template_string' ? unquote(first) : on.t === 'call_expression' && /\.route$/.test(str(field(on, 'function') ?? on)) ? unquote(field(on, 'arguments')!.k[0] ?? on) : null
      const h = VERBS.test(verb) && to != null && /^[/*]/.test(to) ? inner(last) : null
      if (h) named.set(h, { n: `${verb === 'del' ? 'delete' : verb} ${to}`, p: at(field(f, 'property')!), whole: h, kind: 'function', force: true, route: { verb: verb === 'del' ? 'DELETE' : verb === 'all' ? 'ANY' : verb.toUpperCase(), path: to!, on: expr(on) } })
    }
    return { k: 'call', f: expr(f), args: list.map(expr), ts: targs(n) }
  }

  function expr(n: Node): X {
    switch (n.t) {
      case 'identifier':
      case 'shorthand_property_identifier':
        return str(n) === 'undefined' ? { k: 'lit', n: '' } : { k: 'name', n: str(n), p: at(n) }
      case 'this':
        return { k: 'this' }
      case 'super':
        return { k: 'super', p: at(n) }
      case 'string':
        return { k: 'lit', n: 'string', v: unquote(n) }
      case 'template_string':
        return n.k.length ? some([...n.k.flatMap((x) => (x.t === 'template_substitution' ? x.k.map(expr) : [])), { k: 'lit', n: 'string' }], []) : { k: 'lit', n: 'string', v: unquote(n) }
      case 'number':
        return { k: 'lit', n: 'number' }
      case 'true':
      case 'false':
        return { k: 'lit', n: 'boolean' }
      case 'null':
      case 'undefined':
        return { k: 'lit', n: '' }
      case 'regex':
        return { k: 'lit', n: 'RegExp' }
      case 'member_expression':
      case 'nested_identifier': {
        const o = field(n, 'object') ?? n.k[0], f = field(n, 'property') ?? n.k.at(-1)!
        return { k: 'get', o: expr(o), n: str(f), p: at(f) }
      }
      case 'subscript_expression': {
        const o = field(n, 'object')!, i = field(n, 'index')
        return i?.t === 'string' ? { k: 'get', o: expr(o), n: unquote(i), p: NOWHERE } : { k: 'at', o: expr(o), i: i ? expr(i) : some([]) }
      }
      case 'call_expression':
        return call(n)
      case 'new_expression':
        return { k: 'call', f: expr(field(n, 'constructor')!), args: field(n, 'arguments')?.k.map(expr) ?? [], ts: targs(n), make: true }
      case 'arrow_function':
      case 'function_expression':
      case 'generator_function': {
        const by = named.get(n), name = field(n, 'name')
        const d = fun(n, by ?? (name ? { n: str(name), p: at(name) } : null), by?.whole ?? n, by?.kind ?? 'function', by?.force)
        if (by?.route) d.route = by.route
        return { k: 'fn', d }
      }
      case 'function_declaration':
      case 'generator_function_declaration':
      case 'function_signature': {
        const name = field(n, 'name')
        return { k: 'fn', d: fun(n, name ? { n: str(name), p: at(name) } : { n: 'default', p: at(n) }) }
      }
      case 'class_declaration':
      case 'abstract_class_declaration':
      case 'class':
        return { k: 'cls', d: cls(n) }
      case 'interface_declaration':
      case 'enum_declaration':
        return { k: 'cls', d: cls(n) }
      case 'type_alias_declaration': {
        const name = field(n, 'name')!
        return { k: 'alias', n: str(name), p: at(name), body: span(n), tps: tps(n), t: type(field(n, 'value')!) }
      }
      case 'internal_module':
      case 'module': {
        const name = field(n, 'name')!, b = field(n, 'body')
        return { k: 'space', n: str(name), p: at(name), code: b ? b.k.map(expr) : [] }
      }
      case 'object':
        return { k: 'obj', ps: n.k.flatMap(prop) }
      case 'array':
        return { k: 'arr', es: n.k.map((x) => (x.t === 'spread_element' && x.k[0] ? { k: 'elem', e: expr(x.k[0]) } : expr(x))) }
      case 'spread_element':
        return n.k[0] ? { k: 'elem', e: expr(n.k[0]) } : some([])
      case 'await_expression':
        return n.k[0] ? { k: 'wait', e: expr(n.k[0]) } : some([])
      case 'as_expression':
      case 'satisfies_expression': {
        const t = n.k[1]
        return t && TYPE.has(t.t) ? { k: 'as', e: expr(n.k[0]), t: type(t) } : expr(n.k[0])
      }
      case 'type_assertion':
        return n.k.length > 1 ? { k: 'as', e: expr(n.k.at(-1)!), t: targs({ ...n, k: [n.k[0]] })[0] ?? { k: 'lit', n: '' } } : many(n)
      case 'non_null_expression':
      case 'parenthesized_expression':
        return n.k.length ? expr(n.k[0]) : some([])
      case 'ternary_expression': {
        const a = expr(field(n, 'consequence')!), b = expr(field(n, 'alternative')!)
        return { k: 'all', es: [expr(field(n, 'condition')!), a, b], out: [a, b] }
      }
      case 'binary_expression': {
        const l = field(n, 'left'), r = field(n, 'right')
        if (!l || !r) return many(n)
        const op = text.slice(l.e, r.s).trim(), a = expr(l), b = expr(r)
        if (op === '||' || op === '??') return { k: 'all', es: [a, b], out: [a, b] }
        if (op === '&&') return { k: 'all', es: [a, b], out: [b] }
        const is: X = { k: 'lit', n: /^([<>=!]=*|in|instanceof)$/.test(op) ? 'boolean' : op === '+' ? '' : 'number' }
        return { k: 'all', es: [a, b, is], out: [is] }
      }
      case 'sequence_expression': {
        const es = n.k.map(expr)
        return { k: 'all', es, out: es.slice(-1) }
      }
      case 'assignment_expression': {
        const l = field(n, 'left')!, r = field(n, 'right')!
        const f = l.t === 'member_expression' ? inner(r) : null
        // app.use = function () {}, Thing.prototype.go = function () {}
        if (f && field(l, 'property')) named.set(f, { n: str(field(l, 'property')!), p: at(field(l, 'property')!), whole: n, kind: 'method' })
        if (l.t === 'object_pattern' || l.t === 'array_pattern') return { k: 'var', pat: pat(l), t: null, e: expr(r), body: span(n) }
        return { k: 'set', to: expr(l), e: expr(r) }
      }
      case 'variable_declaration':
      case 'lexical_declaration':
        return some(n.k.filter((d) => d.t === 'variable_declarator').map((d, _, all) => declare(d, all.length === 1 ? n : d)))
      case 'statement_block':
        return { k: 'block', es: n.k.map(expr), out: null }
      case 'for_in_statement': {
        const l = field(n, 'left')!, r = expr(field(n, 'right')!), keys = /\bin\b/.test(text.slice(l.e, field(n, 'right')!.s))
        return { k: 'block', es: [{ k: 'var', pat: pat(l), t: null, e: keys ? some([r, { k: 'lit', n: 'string' }]) : { k: 'elem', e: r }, body: span(l) }, ...stmts(field(n, 'body'))], out: null }
      }
      case 'for_statement':
      case 'switch_case':
      case 'switch_default':
        return { k: 'block', es: n.k.map(expr), out: null }
      case 'catch_clause': {
        const p = field(n, 'parameter')
        return { k: 'block', es: [...(p ? [{ k: 'var', pat: pat(p), t: null, e: null, body: span(p) } satisfies X] : []), ...stmts(field(n, 'body'))], out: null }
      }
      case 'return_statement':
        return { k: 'ret', e: n.k[0] ? expr(n.k[0]) : null }
      case 'yield_expression':
        return { k: 'ret', e: n.k[0] ? expr(n.k[0]) : null, give: true }
      case 'expression_statement':
        return n.k.length ? expr(n.k[0]) : some([])
      case 'jsx_element': {
        const open = field(n, 'open_tag') ?? child(n, 'jsx_opening_element')
        return { k: 'jsx', f: jsxName(open && field(open, 'name')), ps: open ? attrs(open) : [], kids: n.k.filter((x) => x.f !== 'open_tag' && x.f !== 'close_tag' && !/^jsx_(text|opening_element|closing_element)$/.test(x.t)).map(expr) }
      }
      case 'jsx_self_closing_element':
        return { k: 'jsx', f: jsxName(field(n, 'name')), ps: attrs(n), kids: [] }
      case 'jsx_expression':
        return n.k[0] ? expr(n.k[0]) : some([])
      case 'jsx_text':
      case 'break_statement':
      case 'continue_statement':
      case 'empty_statement':
      case 'property_identifier':
      case 'statement_identifier':
        return some([])
      case 'labeled_statement':
        return some(n.k.slice(1).map(expr))
      case 'import_statement':
        return imported(n)
      case 'export_statement':
        return exported(n)
      case 'ambient_declaration':
        return many(n)
      case 'decorator':
        return n.k[0] ? expr(n.k[0]) : some([])
      default:
        return TYPE.has(n.t) ? { k: 'type', t: type(n) } : many(n)
    }
  }

  // ---------- classes ----------
  const notes = (n: Node): X[] => n.k.filter((x) => x.t === 'decorator').map(expr)
  function members(d: Cls, body: Node): Cls {
    let waiting: X[] = []
    for (const m of body.k) {
      if (m.t === 'decorator') {
        waiting.push(expr(m))
        continue
      }
      const own = [...waiting, ...notes(m)], key = field(m, 'name')
      waiting = []
      if (m.t === 'class_static_block') d.code.push(...stmts(field(m, 'body')))
      else if (m.t === 'enum_assignment' || (d.kind === 'enum' && m.t === 'property_identifier')) {
        const k = key ?? m
        d.flds.push({ n: unquote(k), p: at(k), body: span(m), t: null, e: { k: 'lit', n: 'number' }, still: true, notes: [] })
        const v = field(m, 'value')
        if (v) d.code.push(expr(v))
      } else if (!key || key.t === 'computed_property_name') {
        if (m.t === 'call_signature') {
          const ret = field(m, 'return_type')
          ;(d.calls ??= []).push({ k: 'fn', tps: tps(m), ps: params(field(m, 'parameters')), ret: ret ? type(ret) : null })
        }
        if (m.t !== 'index_signature') continue
        const t = field(m, 'type')
        if (t) d.code.push({ k: 'type', t: type(t) })
      } else if (m.t === 'method_definition' || m.t === 'abstract_method_signature' || m.t === 'method_signature') {
        const n = unquote(key), made = n === 'constructor' && d.kind === 'class'
        const f = fun(m, { n: made ? d.n : n, p: at(key) }, m, made ? 'constructor' : has(m, 'get', key) ? 'getter' : has(m, 'set', key) ? 'setter' : 'method', !!d.n)
        f.still = has(m, 'static', key)
        f.notes = own
        f.own &&= !!d.n
        // @Body() on a parameter
        for (const p of field(m, 'parameters')?.k ?? []) f.code.unshift(...notes(p))
        d.funs.push(f)
        // constructor(private readonly users: Users)
        if (made)
          for (const p of field(m, 'parameters')?.k ?? []) {
            const x = field(p, 'pattern'), t = field(p, 'type')
            if (x?.t === 'identifier' && /^(@.*\)\s*)?\s*(public|private|protected|readonly|override)\b/s.test(str(p))) d.flds.push({ n: str(x), p: at(x), body: span(p), t: t ? type(t) : null, e: null, notes: [] })
          }
      } else if (m.t === 'public_field_definition' || m.t === 'property_signature' || m.t === 'field_definition') {
        const t = field(m, 'type'), v = field(m, 'value'), f = inner(v)
        if (f) named.set(f, { n: unquote(key), p: at(key), whole: m, kind: 'method', force: true })
        d.flds.push({ n: unquote(key), p: at(key), body: span(m), t: t ? type(t) : null, e: v ? expr(v) : null, still: has(m, 'static', key), notes: own })
      }
    }
    return d
  }
  function cls(n: Node): Cls {
    const name = field(n, 'name')
    const d: Cls = { n: name ? str(name) : 'default', p: name ? at(name) : at(n), body: span(n), kind: n.t === 'interface_declaration' ? 'interface' : n.t === 'enum_declaration' ? 'enum' : 'class', tps: tps(n), supers: [], impls: [], flds: [], funs: [], code: bounds(n), notes: notes(n) }
    for (const h of n.k.flatMap((x) => (x.t === 'class_heritage' ? x.k : /^extends_(type_)?clause$/.test(x.t) ? [x] : []))) {
      if (h.t === 'implements_clause') d.impls.push(...h.k.map(type))
      else if (h.t === 'extends_type_clause')
        for (const x of h.k) {
          const t = type(x)
          if (t.k === 'ref') d.supers.push({ e: t.path.slice(1).reduce<X>((o, y) => ({ k: 'get', o, ...y }), { k: 'name', ...t.path[0] }), args: t.args })
        }
      else if (h.t === 'extends_clause') d.supers.push({ e: expr(field(h, 'value') ?? h.k[0]), args: targs(h) })
      // plain JavaScript: the class itself, with nothing around it
      else d.supers.push({ e: expr(h), args: [] })
    }
    const body = field(n, 'body')
    if (body) members(d, body)
    // this.x = ... in a method, where no field is written
    const known = new Set([...d.flds.map((f) => f.n), ...d.funs.map((f) => f.n)])
    if (d.kind === 'class') for (const f of d.funs) for (const s of sets(f.code)) if (!known.has(s.n)) {
      known.add(s.n)
      d.flds.push({ ...s, within: f })
    }
    return d
  }
  const sets = (es: X[], out: Fld[] = []): Fld[] => {
    for (const e of es) {
      if (e.k === 'set' && e.to.k === 'get' && e.to.o.k === 'this' && e.to.p[0]) out.push({ n: e.to.n, p: e.to.p, body: [e.to.p[0], e.to.p[1], e.to.p[0], e.to.p[1] + e.to.p[2]], t: null, e: e.e, notes: [] })
      if (e.k === 'all' || e.k === 'block') sets(e.es, out)
    }
    return out
  }

  // ---------- modules ----------
  function imported(n: Node): X {
    const from = field(n, 'source'), clause = child(n, 'import_clause')
    if (!from) return many(n)
    const es: X[] = []
    const add = (name: string, as: Node, p: Node) => es.push({ k: 'imp', from: unquote(from), n: name, as: str(as), p: at(p) })
    for (const c of clause?.k ?? []) {
      if (c.t === 'identifier') add('default', c, c)
      else if (c.t === 'namespace_import') add('*', c.k[0], c.k[0])
      else for (const s of c.k) if (field(s, 'name')) add(unquote(field(s, 'name')!), field(s, 'alias') ?? field(s, 'name')!, field(s, 'name')!)
    }
    return some(es)
  }
  function exported(n: Node): X {
    const d = field(n, 'declaration'), v = field(n, 'value'), from = field(n, 'source'), list = child(n, 'export_clause')
    const source = from ? unquote(from) : null, late = /^export\s+default\b/.test(text.slice(n.s, n.s + 40).replace(/^(@[^\n]*\s+)*/, ''))
    if (d || v) {
      let e: X
      const f = v ? inner(v) : null
      if (f && !field(f, 'name')) named.set(f, { n: fileName(path), p: [span(n)[0], n.s - lineStart(n.s), 6], whole: n, kind: 'function' })
      e = expr((d ?? v)!)
      const own = notes(n)
      if (e.k === 'cls') e.d.notes.push(...own)
      if (e.k === 'fn' && e.d.n === 'default') e.d.n = fileName(path)
      if (e.k === 'cls' && e.d.n === 'default') e.d.n = fileName(path)
      if (late) return some([e, { k: 'exp', n: '', as: 'default', from: null, p: NOWHERE, e }])
      return some([e, ...names(e).map((x): X => ({ k: 'exp', n: x, as: x, from: null, p: NOWHERE }))])
    }
    if (list) return some(list.k.map((s): X => { const a = field(s, 'name')!, b = field(s, 'alias') ?? a; return { k: 'exp', n: unquote(a), as: unquote(b), from: source, p: at(a) } }))
    const space = child(n, 'namespace_export')
    if (source) return { k: 'exp', n: '*', as: space ? str(space.k[0]) : '*', from: source, p: NOWHERE }
    return many(n)
  }
  const lineStart = (i: number) => text.lastIndexOf('\n', i - 1) + 1
  const names = (e: X): string[] => (e.k === 'all' ? e.es.flatMap(names) : e.k === 'var' ? bound(e.pat) : e.k === 'fn' || e.k === 'cls' ? [e.d.n] : e.k === 'alias' || e.k === 'space' ? [e.n] : [])

  const code = (root.t === 'ERROR' ? [root] : root.k).map(expr)
  return { path, lang: 'ts', code, count }
}

/** Every name a pattern introduces. */
export const bound = (p: Pat): string[] =>
  p.k === 'id' ? [p.n] : p.k === 'or' ? bound(p.v) : p.k === 'obj' ? [...p.ps.flatMap((x) => bound(x.v)), ...(p.rest ? bound(p.rest) : [])] : p.k === 'arr' ? [...p.es.flatMap((x) => (x ? bound(x) : [])), ...(p.rest ? bound(p.rest) : [])] : []

/** What to call a module's one nameless function: "useThing" for useThing.ts, "Users" for users/index.tsx. */
export const fileName = (path: string): string => {
  const parts = path.replace(/\.\w+$/, '').split('/')
  const last = /^(index|page|route|layout|mod|__init__)$/.test(parts.at(-1)!) && parts.length > 1 ? parts.filter((x) => !/^[([]/.test(x)).slice(-2).join('-') : parts.at(-1)!
  return last.replace(/[^\w$]+(\w)?/g, (_, c: string | undefined) => (c ?? '').toUpperCase()) || 'default'
}
