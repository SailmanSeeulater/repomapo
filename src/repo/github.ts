import { isTestPath } from '../data/index'

/** A public repo, or one folder of it at one branch, as named in ?repo= and in GitHub's own links. */
export interface RepoRef {
  owner: string
  name: string
  /** What comes after /tree/ or /blob/: a branch, tag or commit, then maybe a folder. */
  rest: string[]
}

/** "owner/name", or any github.com link to a repo or something in it. Null for anything else. */
export function parseRepo(text: string): RepoRef | null {
  const t = text.trim().replace(/^git@github\.com:/i, 'github.com/').replace(/^(git\+)?(https?|ssh|git):\/\/(git@)?/i, '').replace(/^www\./i, '').replace(/[?#].*$/, '').replace(/\/+$/, '')
  const linked = /^github\.com\//i.test(t)
  const [owner, repo, kind, ...rest] = (linked ? t.slice(11) : t).split('/')
  const name = repo?.replace(/\.git$/i, '')
  if (!name || !/^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i.test(owner) || !/^[\w.-]+$/.test(name) || /^\.+$/.test(name)) return null
  const deeper = kind === 'tree' || kind === 'blob'
  if (kind && !deeper && !linked) return null
  const parts = deeper ? rest.map(decode) : []
  return { owner, name, rest: kind === 'blob' ? parts.slice(0, -1) : parts }
}
const decode = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}
export const repoKey = (r: RepoRef) => `${r.owner}/${r.name}${r.rest.length ? '/tree/' + r.rest.join('/') : ''}`

export interface Listing {
  owner: string
  name: string
  commit: string
  /** The folder asked for, "" for the whole repo. */
  folder: string
  /** The files to read. */
  paths: string[]
  /** The tsconfig.json and package.json files that say where its imports lead. */
  settings: string[]
  /** How many files of code there are; more than `paths` when the repo is too big. */
  of: number
}

/** Something to tell the visitor, in words. */
export class Told extends Error {
  /** A token of their own, or a new one, would help. */
  readonly token: boolean
  constructor(why: string, token = false) {
    super(why)
    this.token = token
  }
}

export const MOST = 1500
const BIG = 400_000
/** Languages that can call each other are one kind. */
const KINDS = [/\.(java|kt)$/, /\.[mc]?[jt]sx?$/, /\.py$/]
const JS = KINDS[1]
const READABLE = 'Java, Kotlin, TypeScript, JavaScript and Python'
/** Build output and copies of other people's code; only outside the source folders, where a package may well be called "build". */
const AWAY = /(^|\/)(node_modules|bower_components|site-packages|venv|__pycache__|coverage|build|target|out|dist|vendor|third_party|\.[^/]+)\//
/** Written by a tool, or there to set one up. */
const NOT = /(^|\/)(generated|generated-sources|__generated__|migrations|alembic)\/|(^|\/)it\/(java|kotlin)\/|(^|\/)(package|module)-info\.java$|\.d\.[mc]?ts$|[.-]min\.[mc]?js$|\.(config|conf|setup|gen|generated)\.[mc]?[jt]sx?$|_pb2(_grpc)?\.py$|(^|\/)setup\.py$/
/** About the code, not the code: left out while there is something else. */
const ASIDE = /(^|\/)(examples?|samples?|demos?|docs?|website|bench(marks?)?|perf[\w-]*|playgrounds?)\/|(^|\/)(public|static)\/.*\.js$/i
const outside = (p: string) => p.split(/(?:^|\/)src\//)[0] + (/(?:^|\/)src\//.test(p) ? '/' : '')
const wanted = (p: string) => KINDS.some((k) => k.test(p)) && !NOT.test(p) && !AWAY.test(outside(p))
const LANGS: [string, RegExp][] = [['Go', /\.go$/], ['Rust', /\.rs$/], ['C#', /\.cs$/], ['Ruby', /\.rb$/], ['PHP', /\.php$/], ['Swift', /\.swift$/], ['C or C++', /\.(c|cc|cpp|h|hpp)$/], ['Scala', /\.scala$/], ['Dart', /\.dart$/], ['Vue', /\.vue$/], ['Svelte', /\.svelte$/], ['Lua', /\.lua$/], ['Elixir', /\.exs?$/], ['shell scripts', /\.sh$/]]

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

async function ask(get: Fetch, url: string, accept: string, called: string): Promise<Response | null> {
  let res: Response
  try {
    res = await get(url, { headers: { Accept: accept } })
  } catch {
    throw new Told('GitHub could not be reached. Check your connection and try again.')
  }
  if (res.ok) return res
  if (res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') !== null && +res.headers.get('x-ratelimit-remaining')! === 0)) {
    const of = Number(res.headers.get('x-ratelimit-limit')) || 60, own = of > 60
    const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000
    const when = `${reset ? 'after ' + new Date(reset).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'in an hour'}`
    throw new Told(own ? `The ${of.toLocaleString('en')} lookups your token has each hour are used up. Try again ${when}.` : `GitHub answers ${of} lookups an hour for each visitor, and yours are used up. Try again ${when}, or add a GitHub token for 5,000.`, !own)
  }
  if (res.status === 401) throw new Told('GitHub did not accept your token.', true)
  if (res.status === 409) throw new Told(`${called} is empty.`)
  if (res.status === 404 || res.status === 422) return null
  throw new Told(`GitHub answered with an error (${res.status}). Try again in a minute.`)
}

/** Which commit a link means. A branch may have slashes in it, so a longer and longer name is tried. */
export async function resolve(ref: RepoRef, get: Fetch): Promise<{ commit: string; folder: string }> {
  const called = `${ref.owner}/${ref.name}`
  for (let n = ref.rest.length ? 1 : 0; n <= Math.min(ref.rest.length, 3); n++) {
    const at = n ? ref.rest.slice(0, n).join('/') : 'HEAD'
    const res = await ask(get, `https://api.github.com/repos/${called}/commits/${encodeURIComponent(at)}`, 'application/vnd.github.sha', called)
    if (res) return { commit: (await res.text()).trim(), folder: ref.rest.slice(n).join('/') }
  }
  throw new Told(ref.rest.length ? `There is no public ${called} with a branch called ${ref.rest[0]}.` : `There is no public repo at ${called}. Check the spelling. Private repos can't be read here.`)
}

/** The source files of a repo at a commit: one request, however many there are. */
export async function list(ref: RepoRef, commit: string, folder: string, get: Fetch): Promise<Listing> {
  const called = `${ref.owner}/${ref.name}`
  const res = await ask(get, `https://api.github.com/repos/${called}/git/trees/${commit}?recursive=1`, 'application/vnd.github+json', called)
  if (!res) throw new Told(`The files of ${called} could not be listed.`)
  const body = (await res.json()) as { tree: { path: string; type: string; size?: number }[] }
  const all = body.tree.filter((f) => f.type === 'blob' && (!folder || f.path.startsWith(folder + '/')))
  // what a folder is called matters from the one asked for down
  const under = (p: string) => (folder ? p.slice(folder.length + 1) : p)
  let code = all.filter((f) => wanted(under(f.path)) && !isTestPath(f.path) && (f.size ?? 0) < BIG).map((f) => f.path)
  const main = code.filter((p) => !ASIDE.test(outside(under(p))))
  if (main.length) code = main
  // a few scripts in another language are not what the repo is
  const some = KINDS.filter((k) => code.filter((p) => k.test(p)).length >= code.length * 0.05)
  code = code.filter((p) => some.some((k) => k.test(p)))
  if (!code.length) {
    if (folder && !all.length) throw new Told(`There is no folder called ${folder} in ${called}.`)
    const [most] = LANGS.map(([n, re]) => [n, all.filter((f) => re.test(f.path)).length] as const).filter((x) => x[1]).sort((a, b) => b[1] - a[1])
    throw new Told(`${called} has no code ${folder ? 'in that folder ' : ''}that can be mapped yet${most ? `: it is mostly ${most[0]}` : ''}. ${READABLE} can.`)
  }
  const paths = pick(code, MOST)
  return { owner: ref.owner, name: ref.name, commit, folder, paths, settings: settingsFor(paths, body.tree.map((f) => f.path)), of: code.length }
}

/** The settings files in the folders above the scripts, those nearest the top first. */
function settingsFor(paths: string[], all: string[]): string[] {
  const above = new Set<string>()
  for (const p of paths) if (JS.test(p)) for (let d = p; d; ) above.add((d = d.includes('/') ? d.slice(0, d.lastIndexOf('/')) : ''))
  const depth = (p: string) => p.split('/').length
  return all.filter((p) => /(^|\/)(package|jsconfig|tsconfig[\w.-]*)\.json$/.test(p) && above.has(p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')).sort((a, b) => depth(a) - depth(b)).slice(0, 60)
}

/** Folders of nothing but descriptions of data: a client library can have thousands of files of them. */
const TYPES = /(^|\/)(types?|typings|schemas?)(\/|$)/
/** When there are too many: whole modules, the biggest that fit first, so what is shown hangs together. */
export function pick(paths: string[], most: number): string[] {
  if (paths.length <= most) return paths
  const module = (p: string) => (/^(.*?)\/?src\//.exec(p)?.[1] ?? p.split('/')[0]) || '.'
  // the folders inside each module instead, and those inside them, until enough of it fits
  const at = (p: string, deeper: number) => (deeper ? p.split('/').slice(0, -1).slice(0, deeper + 1).join('/') : module(p))
  let best: string[] = []
  for (let deeper = 0; deeper < 6 && best.length < most * 0.6; deeper++) {
    const by = new Map<string, string[]>()
    for (const p of paths) (by.get(at(p, deeper)) ?? by.set(at(p, deeper), []).get(at(p, deeper))!).push(p)
    const out: string[] = []
    for (const [, list] of [...by].sort(([a, x], [b, y]) => Number(TYPES.test(a)) - Number(TYPES.test(b)) || y.length - x.length)) if (out.length + list.length <= most) out.push(...list)
    if (out.length > best.length) best = out
  }
  // one folder with everything in it: its files in order, up to the limit
  return best.length >= most / 3 ? best : paths.slice(0, most)
}

/** Reads every file, a dozen or so at a time. Answers how many could not be read. */
export async function readAll(l: Listing, get: Fetch, each: (path: string, text: string | null) => void): Promise<number> {
  const at = `https://raw.githubusercontent.com/${l.owner}/${l.name}/${l.commit}/`
  let next = 0, lost = 0
  const one = async () => {
    while (next < l.paths.length) {
      const path = l.paths[next++]
      const url = at + path.split('/').map(encodeURIComponent).join('/')
      let text: string | null = null
      for (let go = 0; go < 3 && text == null; go++) {
        if (go) await new Promise((r) => setTimeout(r, 400 * go))
        try {
          const res = await get(url)
          if (res.ok) text = await res.text()
          else if (res.status === 404) break
        } catch {
          /* once more */
        }
      }
      if (text == null) lost++
      each(path, text)
    }
  }
  await Promise.all(Array.from({ length: Math.min(16, l.paths.length) }, one))
  return lost
}
