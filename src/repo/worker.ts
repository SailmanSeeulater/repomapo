import { Language, Parser } from 'web-tree-sitter'
import runtime from 'web-tree-sitter/web-tree-sitter.wasm?url'
import kotlin from '@tree-sitter-grammars/tree-sitter-kotlin/tree-sitter-kotlin.wasm?url'
import java from 'tree-sitter-java/tree-sitter-java.wasm?url'
import python from 'tree-sitter-python/tree-sitter-python.wasm?url'
import tsx from 'tree-sitter-typescript/tree-sitter-tsx.wasm?url'
import typescript from 'tree-sitter-typescript/tree-sitter-typescript.wasm?url'
import type { RawIndex } from '../types'
import { list, parseRepo, readAll, repoKey, resolve, Told, type Listing } from './github'
import type { Setting } from './find-mod'
import { withToken } from './token'
import { grammarOf, Reader, VERSION, type Grammar } from './reader'

export type Said =
  | { is: 'listed'; listing: Listing }
  | { is: 'read'; path: string; functions: number }
  | { is: 'done'; raw: RawIndex }
  | { is: 'failed'; why: string; token: boolean }
  /** Nothing more to come: the map is put away for next time. */
  | { is: 'over' }

const GRAMMARS: Record<Grammar, string> = { java, kotlin, python, tsx, typescript }

const say = (m: Said) => postMessage(m)
const bytes = async (url: string) => {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  return new Uint8Array(await res.arrayBuffer())
}

// ---------- maps made before, kept in this browser ----------
const KEEP = 5
const SHELF = 'repomapo-repos'
const shelf = async () => {
  try {
    // only there on https and localhost
    return typeof caches === 'undefined' ? null : await caches.open(SHELF)
  } catch {
    return null
  }
}
const slot = (key: string, commit: string) => `/kept/${VERSION}/${commit}/${encodeURIComponent(key.toLowerCase())}`
async function kept(key: string, commit: string): Promise<RawIndex | null> {
  try {
    const res = await (await shelf())?.match(slot(key, commit))
    return res ? ((await res.json()) as RawIndex) : null
  } catch {
    return null
  }
}
async function keep(key: string, commit: string, raw: RawIndex) {
  try {
    const s = await shelf()
    if (!s) return
    await s.put(slot(key, commit), new Response(JSON.stringify(raw)))
    const all = await s.keys()
    for (const old of all.slice(0, Math.max(0, all.length - KEEP))) await s.delete(old)
  } catch {
    /* no room: it is read again next time */
  }
}

async function open(text: string, token: string | null) {
  const ref = parseRepo(text)
  if (!ref) throw new Told('That is not a link to a GitHub repo. It looks like github.com/owner/name.')
  const get = withToken((url, init) => fetch(url, init), token)
  const key = repoKey(ref)
  const { commit, folder } = await resolve(ref, get)
  const had = await kept(key, commit)
  if (had) {
    say({ is: 'done', raw: had })
    return say({ is: 'over' })
  }

  const listing = await list(ref, commit, folder, get)
  say({ is: 'listed', listing })
  const wanted = [...new Set(listing.paths.map(grammarOf))]
  // the files start coming in while the parser is still loading
  const ready = (async () => {
    const [run, ...files] = await Promise.all([runtime, ...wanted.map((g) => GRAMMARS[g])].map(bytes))
    await Parser.init({ wasmBinary: run.buffer as ArrayBuffer })
    const grammars: Partial<Record<Grammar, Language>> = {}
    for (const [i, g] of wanted.entries()) grammars[g] = await Language.load(files[i])
    return new Reader(new Parser(), grammars)
  })()
  ready.catch(() => {})
  const settings: Setting[] = []
  // one that does not arrive only costs a few links
  const set = readAll({ ...listing, paths: listing.settings }, get, (path, text) => void (text != null && settings.push({ path, text })))
  const work: Promise<void>[] = []
  const lost = await readAll(listing, get, (path, source) => {
    work.push(ready.then((reader) => say({ is: 'read', path, functions: source == null ? 0 : reader.add(path, source) })))
  })
  await Promise.all(work)
  await set
  if (lost === listing.paths.length) throw new Told(token ? `GitHub listed the files of ${ref.owner}/${ref.name} but would not hand them over. If it is private, it can't be mapped, even with a token.` : 'GitHub listed the files but would not hand them over. Try again in a minute.')
  const { index } = (await ready).finish({
    repo: ref.name,
    from: { url: `https://github.com/${ref.owner}/${ref.name}`, commit, path: folder || undefined },
    left: listing.of - listing.paths.length + lost || undefined,
  }, settings)
  if (!index.symbols.some((s) => ['function', 'method', 'constructor'].includes(s.kind ?? ''))) throw new Told(`There are no functions in ${ref.owner}/${ref.name} to map.`)
  say({ is: 'done', raw: index })
  if (!lost) await keep(key, commit, index)
  say({ is: 'over' })
}

onmessage = (e: MessageEvent<{ repo: string; token: string | null }>) => {
  open(e.data.repo, e.data.token).catch((err) => say({ is: 'failed', why: err instanceof Told ? err.message : 'This repo could not be read. Reload the page to try again.', token: err instanceof Told && err.token }))
}
