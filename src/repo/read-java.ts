import { all, child, field, Src, type Ex, type FieldDecl, type FileIr, type FunDecl, type Node, type Param, type Ty, type TypeDecl } from './ir'

const DECL = new Set(['class_declaration', 'interface_declaration', 'enum_declaration', 'record_declaration', 'annotation_type_declaration'])
const TYPE = /^(type_identifier|scoped_type_identifier|generic_type|array_type|integral_type|floating_point_type|boolean_type|void_type|annotated_type)$/

export function readJava(path: string, src: Src, root: Node): FileIr {
  const { str, at, span } = src
  const file: FileIr = { path, lang: 'java', pkg: '', imports: [], types: [], funs: [], fields: [], code: [] }

  // ---------- types ----------
  const type = (n: Node): Ty => {
    switch (n.t) {
      case 'generic_type': {
        const args = child(n, 'type_arguments')
        return { ...type(n.k[0]), args: args ? args.k.map((a) => (a.t === 'wildcard' ? (a.k.length ? type(a.k.at(-1)!) : { parts: [], args: [] }) : type(a))) : [] }
      }
      case 'scoped_type_identifier': {
        const parts = n.k.filter((x) => /identifier$|generic_type/.test(x.t)).flatMap((x) => type(x).parts)
        return { parts, args: [] }
      }
      case 'array_type':
        return { parts: [], args: [], of: type(field(n, 'element') ?? n.k[0]) }
      case 'annotated_type':
        return type(n.k.at(-1)!)
      default:
        return { parts: [{ n: str(n), p: at(n) }], args: [] }
    }
  }
  const tps = (n: Node) => child(n, 'type_parameters')?.k.map((p) => str(child(p, 'type_identifier', 'identifier') ?? p)) ?? []
  const bounds = (n: Node): Ex[] => child(n, 'type_parameters')?.k.flatMap((p) => child(p, 'type_bound')?.k.map((t): Ex => ({ k: 'type', t: type(t) })) ?? []) ?? []

  const notesOf = (n: Node): { names: string[]; code: Ex[] } => {
    const names: string[] = [], code: Ex[] = []
    for (const a of child(n, 'modifiers')?.k ?? []) {
      if (a.t !== 'annotation' && a.t !== 'marker_annotation') continue
      const name = field(a, 'name')!
      names.push(str(name).split('.').at(-1)!)
      code.push(note(a))
    }
    return { names, code }
  }
  const note = (a: Node): Ex => {
    const name = field(a, 'name')!
    const es: Ex[] = [{ k: 'type', t: { parts: [{ n: str(name), p: at(name) }], args: [] } }]
    for (const x of field(a, 'arguments')?.k ?? []) es.push(expr(x.t === 'element_value_pair' ? (field(x, 'value') ?? x) : x))
    return all(es)
  }
  const params = (n: Node | undefined): Param[] =>
    (n?.k ?? []).flatMap((p): Param[] => {
      if (p.t === 'spread_parameter') {
        const d = child(p, 'variable_declarator'), t = p.k.find((x) => TYPE.test(x.t))
        return [{ n: d ? str(field(d, 'name') ?? d) : '', t: t ? type(t) : null, rest: true }]
      }
      if (p.t !== 'formal_parameter') return p.t === 'identifier' ? [{ n: str(p), t: null }] : []
      const name = field(p, 'name'), t = field(p, 'type')
      return [{ n: name ? str(name) : '', t: t && str(t) !== 'var' ? type(t) : null }]
    })
  const paramNotes = (n: Node | undefined): Ex[] => (n?.k ?? []).flatMap((p) => notesOf(p).code)

  // ---------- code ----------
  const many = (n: Node): Ex => all(n.k.map(expr))
  const args = (n: Node | undefined): Ex[] => (n ? n.k.map(expr) : [])
  const block = (n: Node | undefined): Ex[] => (n ? (n.t === 'block' || n.t === 'constructor_body' ? n.k.map(expr) : [expr(n)]) : [])
  const vars = (n: Node): Ex => {
    const t = field(n, 'type')!
    const known = str(t) === 'var' ? null : type(t)
    const out = n.k.filter((d) => d.t === 'variable_declarator').map((d): Ex => {
      const e = field(d, 'value')
      return { k: 'var', n: str(field(d, 'name')!), t: known && field(d, 'dimensions') ? { parts: [], args: [], of: known } : known, e: e ? expr(e) : null }
    })
    return out.length === 1 ? out[0] : { k: 'all', es: out, out: [] }
  }

  function expr(n: Node): Ex {
    switch (n.t) {
      case 'identifier':
        return { k: 'name', n: str(n), p: at(n) }
      case 'this':
        return { k: 'this', label: null }
      case 'super':
        return { k: 'super' }
      case 'field_access': {
        const o = field(n, 'object')!, f = field(n, 'field')!
        if (f.t === 'this') return { k: 'this', label: str(o) }
        return { k: 'get', o: expr(o), n: str(f), p: at(f) }
      }
      case 'scoped_identifier': {
        const o = field(n, 'scope')!, f = field(n, 'name')!
        return { k: 'get', o: expr(o), n: str(f), p: at(f) }
      }
      case 'method_invocation': {
        const o = field(n, 'object'), name = field(n, 'name')!
        // A.super.method(): the interface's own version
        return { k: 'call', o: child(n, 'super') && o?.t !== 'super' ? { k: 'super' } : o ? expr(o) : null, n: str(name), p: at(name), args: args(field(n, 'arguments')) }
      }
      case 'object_creation_expression': {
        const t = field(n, 'type'), body = child(n, 'class_body')
        if (!t) return many(n)
        const as = type(t)
        return { k: 'new', t: as, args: args(field(n, 'arguments')), body: body ? { ...hollow(n, body), supers: [as] } : null }
      }
      case 'explicit_constructor_invocation':
        return { k: 'self', up: field(n, 'constructor')?.t === 'super', p: at(field(n, 'constructor') ?? n), args: args(field(n, 'arguments')) }
      case 'lambda_expression': {
        const p = field(n, 'parameters')!
        const body = field(n, 'body')!
        return { k: 'lam', ps: p.t === 'identifier' ? [{ n: str(p), t: null }] : params(p), body: block(body), it: false }
      }
      case 'method_reference': {
        const o = n.k[0], name = n.k.at(-1)!
        const made = n.k.length === 1 || name.t !== 'identifier'
        const t = TYPE.test(o.t) ? type(o) : null
        return { k: 'ref', o: t ? null : expr(o), t, n: made ? 'new' : str(name), p: made ? at(o) : at(name) }
      }
      case 'cast_expression': {
        const e = field(n, 'value')
        return { k: 'cast', e: e ? expr(e) : null, t: type(field(n, 'type')!) }
      }
      case 'parenthesized_expression':
        return n.k.length ? expr(n.k[0]) : all([])
      case 'array_access':
        return { k: 'at', o: expr(field(n, 'array')!), i: [expr(field(n, 'index')!)] }
      case 'ternary_expression': {
        const a = expr(field(n, 'consequence')!), b = expr(field(n, 'alternative')!)
        return { k: 'all', es: [expr(field(n, 'condition')!), a, b], out: [a, b] }
      }
      case 'assignment_expression': {
        const a = expr(field(n, 'left')!), b = expr(field(n, 'right')!)
        return { k: 'all', es: [a, b], out: [a] }
      }
      case 'instanceof_expression': {
        const right = field(n, 'right'), name = field(n, 'name')
        const es: Ex[] = [expr(field(n, 'left')!)]
        for (const x of n.k) if (x.f !== 'left' && x.f !== 'name') es.push(TYPE.test(x.t) ? { k: 'type', t: type(x) } : expr(x))
        if (name && right) es.push({ k: 'var', n: str(name), t: type(right), e: null })
        return { k: 'all', es, out: [{ k: 'lit', n: 'boolean' }] }
      }
      case 'type_pattern':
      case 'record_pattern_component': {
        const t = n.k.find((x) => TYPE.test(x.t)), name = child(n, 'identifier')
        return t && name ? { k: 'all', es: [{ k: 'type', t: type(t) }, { k: 'var', n: str(name), t: type(t), e: null }], out: [] } : many(n)
      }
      case 'local_variable_declaration':
      case 'field_declaration':
        return vars(n)
      case 'resource': {
        const t = field(n, 'type'), name = field(n, 'name'), e = field(n, 'value')
        return name && t ? { k: 'var', n: str(name), t: str(t) === 'var' ? null : type(t), e: e ? expr(e) : null } : many(n)
      }
      case 'enhanced_for_statement': {
        const t = field(n, 'type')!
        return { k: 'each', n: str(field(n, 'name')!), t: str(t) === 'var' ? null : type(t), e: expr(field(n, 'value')!), body: block(field(n, 'body')) }
      }
      case 'catch_clause': {
        const p = child(n, 'catch_formal_parameter'), t = p && child(p, 'catch_type')
        const es: Ex[] = t ? t.k.slice(1).map((x): Ex => ({ k: 'type', t: type(x) })) : []
        if (p && t) es.push({ k: 'var', n: str(field(p, 'name')!), t: type(t.k[0]), e: null })
        return { k: 'block', es: [...es, ...block(field(n, 'body'))] }
      }
      case 'block':
      case 'for_statement':
      case 'try_with_resources_statement':
      case 'switch_block_statement_group':
      case 'switch_rule':
        return { k: 'block', es: n.k.map(expr) }
      case 'class_literal':
        return { k: 'cast', e: null, t: { parts: [{ n: 'Class', p: [0, 0, 0] }], args: n.k.slice(0, 1).map(type) } }
      case 'string_literal':
        return { k: 'lit', n: 'String' }
      case 'decimal_integer_literal':
        return { k: 'lit', n: /l$/i.test(str(n)) ? 'long' : 'int' }
      case 'true':
      case 'false':
        return { k: 'lit', n: 'boolean' }
      case 'null_literal':
        return { k: 'lit', n: '' }
      case 'annotation':
      case 'marker_annotation':
        return note(n)
      case 'break_statement':
      case 'continue_statement':
        return all([])
      case 'labeled_statement':
        return all(n.k.slice(1).map(expr))
      default:
        if (DECL.has(n.t)) return { k: 'decl', d: decl(n) }
        if (TYPE.test(n.t)) return { k: 'type', t: type(n) }
        return many(n)
    }
  }

  // ---------- declarations ----------
  const hollow = (n: Node, body: Node): TypeDecl => fill({ n: '', p: at(n), body: span(n), kind: 'class', tps: [], supers: [], fields: [], funs: [], types: [], code: [], notes: [] }, body)

  function fill(d: TypeDecl, body: Node): TypeDecl {
    for (const m of body.k) {
      const { names, code } = notesOf(m)
      if (m.t === 'field_declaration' || m.t === 'constant_declaration') {
        d.code.push(...code)
        const t = type(field(m, 'type')!)
        for (const v of m.k.filter((x) => x.t === 'variable_declarator')) {
          const name = field(v, 'name')!, e = field(v, 'value')
          d.fields.push({ n: str(name), p: at(name), body: span(m), kind: 'field', t: field(v, 'dimensions') ? { parts: [], args: [], of: t } : t, init: e ? expr(e) : null, notes: names })
        }
      } else if (/^(method|constructor|compact_constructor|annotation_type_element)_declaration$/.test(m.t)) {
        const name = field(m, 'name')
        if (!name) continue
        const ps = field(m, 'parameters'), ret = field(m, 'type'), made = m.t.includes('constructor')
        const thrown = child(m, 'throws')?.k.map((t): Ex => ({ k: 'type', t: type(t) })) ?? []
        d.funs.push({ n: str(name), p: at(name), body: span(m), kind: made ? 'constructor' : 'method', tps: tps(m), params: params(ps), ret: ret ? type(ret) : null, gives: null, code: [...code, ...bounds(m), ...paramNotes(ps), ...thrown, ...block(field(m, 'body'))] })
      } else if (m.t === 'enum_constant') {
        const name = field(m, 'name')!, inner = child(m, 'class_body')
        const e: Ex = { k: 'new', t: { parts: [{ n: d.n, p: [0, 0, 0] }], args: [] }, args: args(field(m, 'arguments')), body: inner ? { ...hollow(m, inner), supers: [{ parts: [{ n: d.n, p: [0, 0, 0] }], args: [] }] } : null }
        d.fields.push({ n: str(name), p: at(name), body: span(m), kind: 'field', t: { parts: [{ n: d.n, p: [0, 0, 0] }], args: [] }, init: e, notes: names })
      } else if (m.t === 'enum_body_declarations') fill(d, m)
      else if (DECL.has(m.t)) d.types.push(decl(m))
      else if (m.t === 'static_initializer' || m.t === 'block') d.code.push({ k: 'block', es: (child(m, 'block') ?? m).k.map(expr) })
    }
    return d
  }

  function decl(n: Node): TypeDecl {
    const name = field(n, 'name') ?? child(n, 'identifier')!
    const { names, code } = notesOf(n)
    const up = ['superclass', 'super_interfaces', 'extends_interfaces'].flatMap((t) => child(n, t)?.k ?? []).flatMap((x) => (x.t === 'type_list' || x.t === 'interface_type_list' ? x.k : [x])).map(type)
    const d: TypeDecl = {
      n: str(name), p: at(name), body: span(n),
      kind: n.t === 'interface_declaration' || n.t === 'annotation_type_declaration' ? 'interface' : n.t === 'enum_declaration' ? 'enum' : 'class',
      tps: tps(n), supers: up, fields: [], funs: [], types: [], code: [...code, ...bounds(n)], notes: names,
    }
    if (n.t === 'record_declaration') {
      d.record = true
      for (const p of field(n, 'parameters')?.k ?? []) {
        const pn = field(p, 'name'), t = field(p, 'type')
        d.code.push(...notesOf(p).code)
        if (pn && t) d.fields.push({ n: str(pn), p: at(pn), body: span(p), kind: 'field', t: type(t), init: null, notes: [], param: true } satisfies FieldDecl)
      }
    }
    const body = field(n, 'body')
    return body ? fill(d, body) : d
  }

  const top = (nodes: typeof root.k) => {
    for (const n of nodes) {
      if (n.t === 'package_declaration') file.pkg = str(n.k.at(-1)!)
      else if (n.t === 'import_declaration') {
        const name = child(n, 'scoped_identifier', 'identifier')
        if (!name) continue
        const last = name.t === 'identifier' ? name : field(name, 'name')!
        file.imports.push({ path: str(name), p: at(last), all: !!child(n, 'asterisk'), as: str(last), member: /^import\s+static\b/.test(str(n)) })
      } else if (DECL.has(n.t)) file.types.push(decl(n))
      else if (n.t === 'method_declaration') file.funs.push(...fill({ n: '', p: at(n), body: span(n), kind: 'class', tps: [], supers: [], fields: [], funs: [], types: [], code: [], notes: [] }, { ...root, k: [n] }).funs.map((f): FunDecl => ({ ...f, kind: 'function' })))
      // broken code: what is whole in it still counts
      else if (n.t === 'ERROR') top(n.k)
    }
  }
  top(root.t === 'ERROR' ? [root] : root.k)
  return file
}
