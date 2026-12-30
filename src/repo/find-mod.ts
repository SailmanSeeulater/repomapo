import type { Mod } from './mod-ir'

/** Settings of a repo that say where an import leads: tsconfig.json and package.json files. */
export interface Setting {
  path: string
  text: string
}

const dir = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
const join = (a: string, b: string): string => {
  const out: string[] = []
  for (const x of `${a}/${b}`.split('/')) {
    if (x === '..') out.pop()
    else if (x && x !== '.') out.push(x)
  }
  return out.join('/')
}
/** JSON as people write it in tsconfig.json: with comments and commas too many. */
const loose = (text: string): Record<string, never> | null => {
  const bare = text.replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === '"' ? m : '')).replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/g, (m) => (m[0] === '"' ? m : ''))
  try {
    return JSON.parse(bare)
  } catch {
    return null
  }
}

const TAILS = ['', '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '/index.ts', '/index.tsx', '/index.js', '/index.jsx', '/index.mjs']

/** Answers which file an import means; null when it is a library's. */
export function finder(mods: Mod[], settings: Setting[]): (from: string, mod: Mod) => Mod | null {
  const ts = new Map<string, Mod>(), py = new Map<string, Mod>()
  for (const m of mods) (m.lang === 'ts' ? ts : py).set(m.path, m)

  // ---------- TypeScript and JavaScript ----------
  const file = (path: string): Mod | null => {
    for (const t of TAILS) {
      const m = ts.get(path + t)
      if (m) return m
    }
    // import './x.js' where x.ts is meant
    const bare = path.replace(/\.[mc]?jsx?$/, '')
    if (bare !== path) for (const t of ['.ts', '.tsx', '.mts', '.cts']) if (ts.has(bare + t)) return ts.get(bare + t)!
    return null
  }
  interface Config { at: string; base: string | null; paths: [string, string[]][] }
  const configs: Config[] = []
  const packages: { name: string; at: string; main: string[] }[] = []
  const read = new Map(settings.map((s) => [s.path, loose(s.text) as { compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> }; extends?: string | string[]; name?: string; source?: string; main?: string; module?: string } | null]))
  const pathsOf = (path: string, seen: Set<string>): Config | null => {
    const c = read.get(path)
    if (!c || seen.has(path)) return null
    seen.add(path)
    const at = dir(path), o = c.compilerOptions
    if (o?.paths || o?.baseUrl) return { at, base: o.baseUrl != null ? join(at, o.baseUrl) : null, paths: Object.entries(o.paths ?? {}).map(([k, v]) => [k, (Array.isArray(v) ? v : []).map((x) => join(o.baseUrl != null ? join(at, o.baseUrl) : at, x))]) }
    for (const up of [c.extends ?? []].flat()) {
      const hit = up.startsWith('.') ? pathsOf(join(at, /\.json$/.test(up) ? up : up + '.json'), seen) : null
      if (hit) return { ...hit, at }
    }
    return null
  }
  for (const [path, c] of read) {
    if (/(^|\/)package\.json$/.test(path)) {
      if (c?.name) packages.push({ name: c.name, at: dir(path), main: [c.source, c.module, c.main].filter((x): x is string => typeof x === 'string') })
    } else {
      const got = pathsOf(path, new Set())
      if (got) configs.push(got)
    }
  }
  const under = (path: string, d: string) => !d || path.startsWith(d + '/')
  configs.sort((a, b) => b.at.length - a.at.length)
  packages.sort((a, b) => b.name.length - a.name.length)

  const findTs = (from: string, mod: Mod): Mod | null => {
    const clean = from.replace(/[?#].*$/, '')
    if (clean.startsWith('.')) return file(join(dir(mod.path), clean))
    for (const c of configs) {
      if (!under(mod.path, c.at)) continue
      for (const [pattern, to] of c.paths) {
        const [a, b] = pattern.split('*')
        if (b == null ? clean !== pattern : !(clean.startsWith(a) && clean.endsWith(b) && clean.length >= a.length + b.length)) continue
        const mid = b == null ? '' : clean.slice(a.length, clean.length - b.length)
        for (const t of to) {
          const hit = file(t.replace('*', mid))
          if (hit) return hit
        }
      }
      const hit = c.base != null && file(join(c.base, clean))
      if (hit) return hit
    }
    for (const p of packages) {
      if (clean !== p.name && !clean.startsWith(p.name + '/')) continue
      const rest = clean.slice(p.name.length + 1)
      const tries = rest ? [rest, 'src/' + rest, 'lib/' + rest] : ['src/index', 'index', 'src/main', 'lib/index', ...p.main.flatMap((m) => [m, m.replace(/^(\.\/)?(dist|build|lib|out)\//, 'src/')]), 'src/' + p.name.split('/').at(-1)]
      for (const t of tries) {
        const hit = file(join(p.at, t.replace(/\.d\.ts$/, '')))
        if (hit) return hit
      }
    }
    // the usual short names for the source folder, when no settings say so
    const short = /^(@|~|src|#)\/(.*)$/.exec(clean)
    if (short) for (let d = dir(mod.path); ; d = dir(d)) {
      for (const base of [join(d, 'src'), d, join(d, 'app')]) {
        const hit = file(join(base, short[2]))
        if (hit) return hit
      }
      if (!d) break
    }
    return null
  }

  // ---------- Python ----------
  const folders = new Set<string>()
  for (const p of py.keys()) for (let d = dir(p); d; d = dir(d)) folders.add(d)
  const pack = (path: string): Mod | null => py.get(path + '.py') ?? py.get(path + '/__init__.py') ?? null
  /** Where packages start: a folder that is not itself one. */
  const roots = [...new Set(['', ...folders])].filter((d) => !py.has(d ? d + '/__init__.py' : '__init__.py'))
  const holds = new Map<string, string[]>()
  for (const p of [...py.keys(), ...folders]) {
    const d = dir(p), n = p.slice(d ? d.length + 1 : 0).replace(/\.py$/, '')
    if (roots.includes(d)) (holds.get(n) ?? holds.set(n, []).get(n)!).push(d)
  }
  const near = (a: string, b: string) => {
    let i = 0
    while (i < a.length && a[i] === b[i]) i++
    return i
  }
  const findPy = (from: string, mod: Mod): Mod | null => {
    const dots = /^\.+/.exec(from)?.[0].length ?? 0
    const parts = from.slice(dots).split('.').filter(Boolean).join('/')
    if (dots) {
      let d = dir(mod.path)
      for (let i = 1; i < dots; i++) d = dir(d)
      return parts ? pack(join(d, parts)) : pack(d)
    }
    const where = [...(holds.get(parts.split('/')[0]) ?? [])].sort((a, b) => near(b, mod.path) - near(a, mod.path) || a.length - b.length)
    for (const d of where) {
      const hit = pack(join(d, parts))
      if (hit) return hit
    }
    return null
  }

  const known = new Map<string, Mod | null>()
  return (from, mod) => {
    const key = `${dir(mod.path)}\n${mod.lang}\n${from}`
    let hit = known.get(key)
    if (hit === undefined) known.set(key, (hit = (mod.lang === 'ts' ? findTs : findPy)(from, mod)))
    return hit
  }
}
