import { all, child, field, Src, type Ex, type FieldDecl, type FileIr, type FunDecl, type Node, type Param, type Ty, type TypeDecl } from './ir'

const TYPE = /^(user_type|nullable_type|non_nullable_type|parenthesized_type|function_type|type_projection)$/
const NAME = /^(identifier|simple_identifier)$/

export function readKotlin(path: string, src: Src, root: Node): FileIr {
  const { str, at, span, text } = src
  const file: FileIr = { path, lang: 'kotlin', pkg: '', imports: [], types: [], funs: [], fields: [], code: [] }
  // names may be written in backticks
  const name = (n: Node) => str(n).replace(/^`|`$/g, '')

  // ---------- types ----------
  const type = (n: Node): Ty => {
    if (n.t === 'user_type') {
      const names = n.k.filter((x) => NAME.test(x.t)), args = n.k.filter((x) => x.t === 'type_arguments').at(-1)
      return { parts: names.map((x) => ({ n: name(x), p: at(x) })), args: args ? args.k.map(type) : [] }
    }
    const inner = n.t === 'function_type' ? undefined : n.k.find((x) => TYPE.test(x.t))
    return inner ? type(inner) : { parts: [], args: [] }
  }
  const typeIn = (n: Node) => n.k.find((x) => TYPE.test(x.t))
  const tps = (n: Node) => child(n, 'type_parameters')?.k.flatMap((p) => (p.k.find((x) => NAME.test(x.t)) ? [name(p.k.find((x) => NAME.test(x.t))!)] : [])) ?? []

  const notesOf = (n: Node): { names: string[]; code: Ex[] } => {
    const names: string[] = [], code: Ex[] = []
    for (const a of child(n, 'modifiers', 'parameter_modifiers')?.k ?? []) {
      if (a.t !== 'annotation') continue
      code.push(note(a))
      const t = typeIn(child(a, 'constructor_invocation') ?? a)
      if (t) names.push(type(t).parts.at(-1)?.n ?? '')
    }
    return { names, code }
  }
  const note = (a: Node): Ex => {
    const call = child(a, 'constructor_invocation') ?? a
    const t = typeIn(call)
    return all([...(t ? [{ k: 'type', t: type(t) } as Ex] : []), ...args(child(call, 'value_arguments'))])
  }

  /** A list where each parameter may be followed by its default value. */
  const params = (n: Node | undefined): { ps: Param[]; code: Ex[] } => {
    const ps: Param[] = [], code: Ex[] = []
    let rest = false
    for (const x of n?.k ?? []) {
      if (x.t === 'parameter_modifiers') {
        rest = /\bvararg\b/.test(str(x))
        code.push(...notesOf({ ...x, k: [x] }).code)
      } else if (x.t === 'parameter') {
        const id = x.k.find((y) => NAME.test(y.t)), t = typeIn(x)
        ps.push({ n: id ? name(id) : '', t: t ? type(t) : null, rest })
        rest = false
      } else if (ps.length) {
        ps[ps.length - 1].optional = true
        code.push(expr(x))
      }
    }
    return { ps, code }
  }

  // ---------- code ----------
  const many = (n: Node): Ex => all(n.k.map(expr))
  const args = (n: Node | undefined): Ex[] =>
    (n?.k ?? []).filter((a) => a.t === 'value_argument').map((a) => {
      // name = value: only the value is an expression
      const named = a.k.length > 1 && NAME.test(a.k[0].t) && /^\s*=/.test(text.slice(a.k[0].e))
      return named ? expr(a.k.at(-1)!) : all(a.k.map(expr), a.k.length === 1 ? undefined : [])
    }).map((e) => (e.k === 'all' && e.es.length === 1 ? e.es[0] : e))
  const block = (n: Node | undefined): Ex[] => (n ? (n.t === 'block' || n.t === 'function_body' ? n.k.flatMap((x) => (x.t === 'block' ? x.k.map(expr) : [expr(x)])) : [expr(n)]) : [])
  const lambda = (n: Node): Ex => {
    const lit = n.t === 'annotated_lambda' ? child(n, 'lambda_literal') : n
    if (!lit) return many(n)
    const head = child(lit, 'lambda_parameters')
    const ps = (head?.k ?? []).map((p): Param => {
      const id = p.k.find((x) => NAME.test(x.t)), t = typeIn(p)
      return p.t === 'variable_declaration' ? { n: id ? name(id) : '', t: t ? type(t) : null } : { n: '', t: null }
    })
    const loose = (head?.k ?? []).filter((p) => p.t === 'multi_variable_declaration').flatMap((p) => p.k.map((v): Ex => ({ k: 'var', n: name(v.k[0] ?? v), t: null, e: null })))
    return { k: 'lam', ps, body: [...loose, ...lit.k.filter((x) => x !== head).map(expr)], it: !head }
  }
  const variable = (n: Node): Ex => {
    const v = child(n, 'variable_declaration'), many = child(n, 'multi_variable_declaration')
    const rest = n.k.filter((x) => !/^(modifiers|variable_declaration|multi_variable_declaration|type_parameters|getter|setter)$/.test(x.t))
    const e = rest.length ? all(rest.map(expr), rest.length === 1 ? undefined : []) : null
    const init = e && e.k === 'all' && e.es.length === 1 ? e.es[0] : e
    if (many) return { k: 'all', es: [...(init ? [init] : []), ...many.k.map((x): Ex => ({ k: 'var', n: name(x.k[0] ?? x), t: null, e: null }))], out: [] }
    const id = v?.k.find((x) => NAME.test(x.t)), t = v && typeIn(v)
    return id ? { k: 'var', n: name(id), t: t ? type(t) : null, e: init } : (init ?? all([]))
  }

  function expr(n: Node): Ex {
    if (NAME.test(n.t)) return { k: 'name', n: name(n), p: at(n) }
    switch (n.t) {
      case 'this_expression':
        return { k: 'this', label: /@(\w+)/.exec(str(n))?.[1] ?? null }
      case 'super_expression':
        return { k: 'super' }
      case 'navigation_expression': {
        const o = n.k[0], f = n.k.at(-1)!
        if (n.k.length < 2 || !NAME.test(f.t)) return many(n)
        // X::name reads like X.name to the parser
        return /::\s*$/.test(text.slice(o.e, f.s)) ? { k: 'ref', o: expr(o), t: null, n: name(f), p: at(f) } : { k: 'get', o: expr(o), n: name(f), p: at(f) }
      }
      case 'callable_reference': {
        const f = n.k.at(-1)
        if (/::\s*class$/.test(str(n)) && f) return { k: 'cast', e: null, t: { parts: [{ n: 'KClass', p: [0, 0, 0] }], args: [NAME.test(f.t) ? { parts: [{ n: name(f), p: at(f) }], args: [] } : TYPE.test(f.t) ? type(f) : { parts: [], args: [] }] } }
        if (!f || !NAME.test(f.t)) return many(n)
        const o = n.k.length > 1 ? n.k[0] : null
        return { k: 'ref', o: o && !TYPE.test(o.t) ? expr(o) : null, t: o && TYPE.test(o.t) ? type(o) : null, n: name(f), p: at(f) }
      }
      case 'call_expression': {
        const f = n.k[0]
        const inner = args(child(n, 'value_arguments')), last = child(n, 'annotated_lambda', 'lambda_literal')
        if (last && last !== f) inner.push(lambda(last))
        const types = (child(n, 'type_arguments')?.k ?? []).map((t): Ex => ({ k: 'type', t: type(t) }))
        const callee = expr(f)
        const call: Ex = callee.k === 'name' ? { k: 'call', o: null, n: callee.n, p: callee.p, args: inner } : callee.k === 'get' ? { k: 'call', o: callee.o, n: callee.n, p: callee.p, args: inner } : all([callee, ...inner])
        return types.length ? { k: 'all', es: [...types, call], out: [call] } : call
      }
      case 'infix_expression': {
        // a to b: a call written without its dot
        const [a, f, b] = n.k
        return b && NAME.test(f.t) ? { k: 'call', o: expr(a), n: name(f), p: at(f), args: [expr(b)] } : many(n)
      }
      case 'annotated_lambda':
      case 'lambda_literal':
        return lambda(n)
      case 'anonymous_function': {
        const { ps, code } = params(child(n, 'function_value_parameters'))
        return { k: 'lam', ps, body: [...code, ...block(child(n, 'function_body', 'block'))], it: false }
      }
      case 'object_literal': {
        const d = body({ n: '', p: at(n), body: span(n), kind: 'object', tps: [], supers: [], fields: [], funs: [], types: [], code: [], notes: [] }, n)
        return { k: 'new', t: d.supers[0] ?? { parts: [], args: [] }, args: [], body: d }
      }
      case 'as_expression':
        return { k: 'cast', e: expr(n.k[0]), t: type(n.k.at(-1)!) }
      case 'type_test':
        return all(n.k.map(expr))
      case 'index_expression':
        return { k: 'at', o: expr(n.k[0]), i: n.k.slice(1).map(expr) }
      case 'parenthesized_expression':
        return n.k.length ? expr(n.k[0]) : all([])
      case 'unary_expression': {
        const e = many(n)
        return e.k === 'all' ? { ...e, out: str(n).endsWith('!!') ? e.es : [] } : e
      }
      case 'binary_expression': {
        const es = n.k.filter((x) => x.f !== 'operator').map(expr)
        return { k: 'all', es, out: n.k.some((x) => x.f === 'operator' && str(x) === '?:') || /^\s*\?:/.test(text.slice(n.k[0]?.e ?? 0)) ? es : [] }
      }
      case 'if_expression': {
        const cond = field(n, 'condition'), rest = n.k.filter((x) => x !== cond).map(expr)
        return { k: 'all', es: [...(cond ? [expr(cond)] : []), ...rest], out: rest }
      }
      case 'when_expression':
      case 'try_expression': {
        const es = n.k.map(expr)
        return { k: 'block', es: [{ k: 'all', es, out: n.t === 'try_expression' ? es : es.slice(1) }] }
      }
      case 'when_entry': {
        const es = n.k.map(expr)
        return { k: 'all', es, out: es.slice(-1) }
      }
      case 'when_subject':
        return child(n, 'variable_declaration') ? variable(n) : many(n)
      case 'property_declaration':
      case 'variable_declaration':
        return variable(n)
      case 'function_declaration':
        return { k: 'fun', d: fun(n, 'function') }
      case 'class_declaration':
      case 'object_declaration':
        return { k: 'decl', d: decl(n) }
      case 'for_statement': {
        const v = child(n, 'variable_declaration'), multi = child(n, 'multi_variable_declaration')
        const rest = n.k.filter((x) => x !== v && x !== multi)
        const id = v?.k.find((x) => NAME.test(x.t)), t = v && typeIn(v)
        if (!rest.length) return all([])
        const loose = (multi?.k ?? []).map((x): Ex => ({ k: 'var', n: name(x.k[0] ?? x), t: null, e: null }))
        return { k: 'each', n: id ? name(id) : '', t: t ? type(t) : null, e: expr(rest[0]), body: [...loose, ...rest.slice(1).flatMap(block)] }
      }
      case 'catch_block': {
        const id = n.k.find((x) => NAME.test(x.t)), t = typeIn(n)
        return { k: 'block', es: [...(id ? [{ k: 'var', n: name(id), t: t ? type(t) : null, e: null } as Ex] : []), ...block(child(n, 'block'))] }
      }
      case 'block':
        return { k: 'block', es: n.k.map(expr) }
      case 'string_literal':
      case 'multiline_string_literal': {
        const es = n.k.filter((x) => x.t === 'interpolation').flatMap((x) => x.k.map(expr))
        return es.length ? { k: 'all', es, out: [{ k: 'lit', n: 'String' }] } : { k: 'lit', n: 'String' }
      }
      case 'number_literal':
        return { k: 'lit', n: /L$/.test(str(n)) ? 'long' : 'int' }
      case 'annotation':
        return note(n)
      case 'return_expression':
      case 'throw_expression':
        // a label is not a name
        return { k: 'all', es: n.k.filter((x) => x.t !== 'label').map(expr), out: [] }
      case 'modifiers':
      case 'label':
        return all([])
      default:
        if (TYPE.test(n.t)) return { k: 'type', t: type(n) }
        return many(n)
    }
  }

  // ---------- declarations ----------
  function fun(n: Node, kind: FunDecl['kind']): FunDecl {
    const id = field(n, 'name') ?? n.k.find((x) => NAME.test(x.t)) ?? n
    const { ps, code } = params(child(n, 'function_value_parameters'))
    const list = n.k.findIndex((x) => x.t === 'function_value_parameters')
    const ret = n.k.find((x, i) => i > list && TYPE.test(x.t)), on = n.k.find((x) => x.e <= id.s && TYPE.test(x.t))
    const b = child(n, 'function_body', 'block')
    const short = b?.t === 'function_body' && b.k.length > 0 && b.k[0].t !== 'block'
    const made = short ? expr(b!.k[0]) : null
    return { n: name(id), p: at(id), body: span(n), kind, tps: tps(n), params: ps, ret: ret ? type(ret) : null, gives: made, code: [...notesOf(n).code, ...code, ...(made ? [made] : block(b))], on: on ? type(on) : undefined }
  }

  function property(n: Node, kind: 'property' = 'property'): { d: FieldDecl | null; code: Ex[] } {
    const v = child(n, 'variable_declaration')
    const id = v?.k.find((x) => NAME.test(x.t))
    const { names, code } = notesOf(n)
    const get = child(n, 'getter'), set = child(n, 'setter')
    const inner = [get, set].flatMap((x) => block(x && child(x, 'function_body', 'block')))
    if (!v || !id) return { d: null, code: [...code, variable(n), ...inner] }
    const on = n.k.find((x) => x.e <= v.s && TYPE.test(x.t))
    const init = variable({ ...n, k: n.k.filter((x) => x !== on) })
    const t = typeIn(v)
    const by = child(n, 'property_delegate')
    let first = init.k === 'var' ? init.e : null
    // by lazy { x }: it is what the block gives
    if (by && first?.k === 'call' && first.args.at(-1)?.k === 'lam') first = { k: 'all', es: [first], out: (first.args.at(-1) as { body: Ex[] }).body.slice(-1) }
    const got = get && child(get, 'function_body')
    return { d: { n: name(id), p: at(id), body: span(n), kind, t: t ? type(t) : null, init: first ?? (got && got.k[0]?.t !== 'block' ? (inner[0] ?? null) : null), notes: names, on: on ? type(on) : undefined }, code: first ? [...code, ...inner] : [...code, ...(got && got.k[0]?.t !== 'block' ? inner.slice(1) : inner)] }
  }

  /** Everything inside a class, an object or an `object :` expression. */
  function body(d: TypeDecl, n: Node): TypeDecl {
    for (const s of child(n, 'delegation_specifiers')?.k ?? []) {
      const call = child(s, 'constructor_invocation'), by = child(s, 'explicit_delegation')
      const t = typeIn(call ?? by ?? s)
      if (t) d.supers.push(type(t))
      if (call) d.code.push(...args(child(call, 'value_arguments')))
      if (by) d.code.push(...by.k.filter((x) => x !== t).map(expr))
    }
    for (const m of child(n, 'class_body', 'enum_class_body')?.k ?? []) {
      if (m.t === 'function_declaration') d.funs.push(fun(m, 'method'))
      else if (m.t === 'property_declaration') {
        const p = property(m)
        if (p.d) d.fields.push(p.d)
        d.code.push(...p.code)
      } else if (m.t === 'secondary_constructor') {
        const f = fun(m, 'constructor'), id = { ...m, e: m.s + 11 }
        const call = child(m, 'constructor_delegation_call')
        const word = /\bconstructor\b/.exec(str(m))
        const p = at({ ...id, s: m.s + (word?.index ?? 0), e: m.s + (word?.index ?? 0) + 11 })
        d.funs.push({ ...f, n: d.n, p, ret: null, code: [...f.code, ...(call ? [{ k: 'self', up: /^super/.test(str(call)), p: at({ ...call, e: call.s + (/^super/.test(str(call)) ? 5 : 4) }), args: args(child(call, 'value_arguments')) } as Ex] : [])] })
      } else if (m.t === 'enum_entry') {
        const id = m.k.find((x) => NAME.test(x.t))
        if (!id) continue
        const own: Ty = { parts: [{ n: d.n, p: [0, 0, 0] }], args: [] }
        const inner = child(m, 'class_body') ? { ...body({ n: '', p: at(m), body: span(m), kind: 'class', tps: [], supers: [], fields: [], funs: [], types: [], code: [], notes: [] }, m), supers: [own] } : null
        d.fields.push({ n: name(id), p: at(id), body: span(m), kind: 'property', t: own, init: { k: 'new', t: own, args: args(child(m, 'value_arguments')), body: inner }, notes: [] })
      } else if (m.t === 'companion_object') d.types.push(decl(m))
      else if (m.t === 'class_declaration' || m.t === 'object_declaration') d.types.push(decl(m))
      else if (m.t === 'anonymous_initializer') d.code.push({ k: 'block', es: block(child(m, 'block')) })
    }
    return d
  }

  function decl(n: Node): TypeDecl {
    const id = field(n, 'name') ?? n.k.find((x) => NAME.test(x.t))
    const { names, code } = notesOf(n)
    const mods = child(n, 'modifiers')
    const word = /^\s*(?:fun\s+)?(class|interface|object|companion)\b/.exec(text.slice(mods?.e ?? n.s, n.e))?.[1]
    const d: TypeDecl = {
      n: id ? name(id) : 'Companion', p: at(id ?? { ...n, e: Math.min(n.e, n.s + 16) }), body: span(n),
      kind: word === 'interface' ? 'interface' : n.t !== 'class_declaration' ? 'object' : /\benum\b/.test(mods ? str(mods) : '') || child(n, 'enum_class_body') ? 'enum' : 'class',
      tps: tps(n), supers: [], fields: [], funs: [], types: [], code, notes: names, companion: n.t === 'companion_object',
    }
    const list = child(n, 'primary_constructor')
    if (list) {
      d.ctor = []
      for (const p of child(list, 'class_parameters')?.k ?? []) {
        if (p.t !== 'class_parameter') continue
        const pid = p.k.find((x) => NAME.test(x.t)), t = typeIn(p)
        if (!pid) continue
        const init = p.k.filter((x) => x.s > (t ?? pid).e).map(expr)
        const about = notesOf(p)
        d.code.push(...about.code, ...init)
        d.ctor.push({ n: name(pid), t: t ? type(t) : null, optional: init.length > 0, rest: /\bvararg\b/.test(text.slice(p.s, pid.s)) })
        if (/\b(val|var)\s+$/.test(text.slice(p.s, pid.s))) d.fields.push({ n: name(pid), p: at(pid), body: span(p), kind: 'property', t: t ? type(t) : null, init: null, notes: about.names, param: true })
      }
    }
    return body(d, n)
  }

  const top = (nodes: Node[]) => {
    for (const n of nodes) {
      if (n.t === 'package_header') file.pkg = str(n.k.at(-1)!).replace(/\s/g, '')
      else if (n.t === 'import' || n.t === 'import_header') {
        const id = child(n, 'qualified_identifier', 'identifier')
        if (!id) continue
        const names = id.t === 'qualified_identifier' ? id.k : [id], last = names.at(-1)!
        const as = n.k.find((x) => x !== id && NAME.test(x.t))
        file.imports.push({ path: names.map(name).join('.'), p: at(last), all: /\.\s*\*\s*;?$/.test(str(n).trim()), as: name(as ?? last), member: false })
      } else if (n.t === 'class_declaration' || n.t === 'object_declaration') file.types.push(decl(n))
      else if (n.t === 'function_declaration') file.funs.push(fun(n, 'function'))
      else if (n.t === 'property_declaration') {
        const p = property(n)
        if (p.d) file.fields.push(p.d)
        file.code.push(...p.code)
      } else if (n.t === 'ERROR' || n.t === 'import_list') top(n.k)
    }
  }
  top(root.t === 'ERROR' ? root.k : root.k)
  return file
}
