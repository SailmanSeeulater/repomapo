import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Language, Parser } from 'web-tree-sitter'
import { beforeAll, describe, expect, it } from 'vitest'
import { calls, isCallable, qualifiedName } from '../src/data/callGraph'
import { buildIndex } from '../src/data/index'
import { buildModel } from '../src/data/model'
import { list, parseRepo, pick, readAll, repoKey, resolve } from '../src/repo/github'
import { Reader } from '../src/repo/reader'
import type { Index, RawIndex } from '../src/types'

const wasm = (p: string) => readFileSync(createRequire(import.meta.url).resolve(p))
let grammars: { java: Language; kotlin: Language }
beforeAll(async () => {
  await Parser.init()
  grammars = { java: await Language.load(wasm('tree-sitter-java/tree-sitter-java.wasm')), kotlin: await Language.load(wasm('@tree-sitter-grammars/tree-sitter-kotlin/tree-sitter-kotlin.wasm')) }
})
const read = (files: Record<string, string>): Index => {
  const r = new Reader(new Parser(), grammars)
  for (const [path, text] of Object.entries(files)) r.add(path, text)
  return buildIndex(r.finish({ repo: 'x' }).index, 'x')
}
/** "A.f > B.g" for every call between functions. */
const links = (index: Index) => index.syms.filter(isCallable).flatMap((s) => calls(index, s).map((l) => `${qualifiedName(index, s)} > ${qualifiedName(index, l.sym)}${l.impl ? ' (impl)' : ''}`)).sort()

describe('a pasted link', () => {
  it('takes every way GitHub writes a repo', () => {
    for (const t of ['square/okhttp', 'https://github.com/square/okhttp', 'http://www.github.com/square/okhttp/', 'github.com/square/okhttp.git', 'git@github.com:square/okhttp.git', 'ssh://git@github.com/square/okhttp', ' https://github.com/square/okhttp?tab=readme#top ', 'https://github.com/square/okhttp/issues/12']) expect(repoKey(parseRepo(t)!), t).toBe('square/okhttp')
  })
  it('keeps the branch and the folder', () => {
    expect(repoKey(parseRepo('https://github.com/a/b/tree/main/app/src')!)).toBe('a/b/tree/main/app/src')
    expect(parseRepo('https://github.com/a/b/blob/main/app/A.kt')!.rest).toEqual(['main', 'app'])
    expect(parseRepo('a/b/tree/main/app/src')!.rest).toEqual(['main', 'app', 'src'])
  })
  it('refuses what is not one', () => {
    for (const t of ['', 'okhttp', 'https://gitlab.com/a/b', 'github.com/square', '../..', 'a/..', 'src/main/java', '-a/b', 'a b/c', 'https://github.com.evil.com/a/b']) expect(parseRepo(t), t).toBeNull()
  })
})

describe('reading from GitHub', () => {
  const res = (body: string, status = 200, headers = {}) => new Response(body, { status, headers })
  const tree = (paths: string[]) => res(JSON.stringify({ tree: paths.map((path) => ({ path, type: 'blob', size: 10 })) }))
  const ref = parseRepo('a/b')!

  it('finds a branch with a slash in its name', async () => {
    const asked: string[] = []
    const get = async (url: string) => (asked.push(url), url.endsWith('feature%2Fx') ? res('abc\n') : res('', 404))
    expect(await resolve(parseRepo('a/b/tree/feature/x/app')!, get)).toEqual({ commit: 'abc', folder: 'app' })
    expect(asked).toHaveLength(2)
  })
  it('says in words what went wrong', async () => {
    await expect(resolve(ref, async () => res('', 404))).rejects.toThrow('no public repo at a/b')
    await expect(resolve(ref, async () => res('', 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1700000000' }))).rejects.toThrow('60 lookups')
    await expect(resolve(ref, async () => res('', 500))).rejects.toThrow('(500)')
    await expect(resolve(ref, async () => Promise.reject(new TypeError()))).rejects.toThrow('could not be reached')
    await expect(list(ref, 'c', '', async () => tree(['a.ts', 'b.ts', 'c.py']))).rejects.toThrow('mostly TypeScript')
    await expect(list(ref, 'c', 'nope', async () => tree(['a/A.java']))).rejects.toThrow('no folder called nope')
  })
  it('takes the code and leaves tests, build output and vendored code', async () => {
    const l = await list(ref, 'c', '', async () => tree(['src/main/java/a/A.java', 'src/main/java/a/build/B.java', 'src/test/java/a/ATest.java', 'app/src/androidTest/java/T.kt', 'build/gen/C.java', 'x/vendor/D.java', 'src/main/java/a/package-info.java', 'README.md']))
    expect(l.paths).toEqual(['src/main/java/a/A.java', 'src/main/java/a/build/B.java'])
  })
  it('takes whole modules when there is too much', () => {
    const paths = [...Array.from({ length: 6 }, (_, i) => `big/src/main/java/A${i}.java`), ...Array.from({ length: 3 }, (_, i) => `mid/src/main/java/B${i}.java`), 'small/src/main/java/C.java']
    expect(pick(paths, 7).map((p) => p.split('/')[0])).toEqual([...Array(6).fill('big'), 'small'])
    expect(pick(paths, 100)).toBe(paths)
  })
  it('tries a file again, and counts the ones it never gets', async () => {
    const tries = new Map<string, number>()
    const get = async (url: string) => {
      const n = (tries.get(url) ?? 0) + 1
      tries.set(url, n)
      return url.endsWith('gone.java') ? res('', 404) : n < 2 ? res('', 503) : res('text')
    }
    const got: Record<string, string | null> = {}
    expect(await readAll({ ...ref, commit: 'c', folder: '', paths: ['a b/A.java', 'gone.java'], of: 2 }, get, (p, t) => (got[p] = t))).toBe(1)
    expect(got).toEqual({ 'a b/A.java': 'text', 'gone.java': null })
    expect([...tries.keys()][0]).toContain('a%20b/A.java')
  })
})

describe('what calls what', () => {
  it('matches the exact index of the sample', () => {
    const raw = JSON.parse(readFileSync('public/data/sample.json', 'utf8')) as RawIndex
    expect(links(read(Object.fromEntries(raw.files.map((f) => [f.path, f.lines.join('\n')]))))).toEqual(links(buildIndex(raw, 'exact')))
  })

  it('follows Java through fields, interfaces, overloads, lambdas and library containers', () => {
    const index = read({
      'a/Store.java': 'package a;\nimport java.util.*;\npublic interface Store { Optional<Thing> find(String id); List<Thing> all(); }',
      'a/DiskStore.java': 'package a;\nimport java.util.*;\nclass DiskStore implements Store {\n  public Optional<Thing> find(String id) { return Optional.empty(); }\n  public List<Thing> all() { return List.of(); }\n}',
      'a/Thing.java': 'package a;\npublic class Thing {\n  private final String name;\n  Thing(String name) { this.name = name; }\n  Thing() { this("none"); }\n  String label() { return name; }\n  void set(int n) {}\n  void set(String s) {}\n}',
      'b/Shop.java': `package b;
import a.*;
import java.util.stream.Collectors;
class Shop {
  private final Store store;
  Shop(Store store) { this.store = store; }
  String one(String id) { return store.find(id).map(t -> t.label()).orElseThrow(); }
  Object many() { return store.all().stream().filter(t -> ok(t)).map(Thing::label).collect(Collectors.toList()); }
  boolean ok(Thing t) { t.set("x"); return true; }
  void loop() { for (var t : store.all()) t.set(1); }
  void log(String find) { System.out.println(find); }
}`,
    })
    const got = links(index)
    for (const want of ['Shop.one > Store.find', 'Shop.one > Thing.label', 'Shop.many > Store.all', 'Shop.many > Shop.ok', 'Shop.many > Thing.label', 'Shop.ok > Thing.set', 'Shop.loop > Thing.set', 'Store.find > DiskStore.find (impl)', 'Thing.Thing > Thing.Thing']) expect(got).toContain(want)
    expect(got.filter((l) => l.startsWith('Shop.log'))).toEqual([])
    // the text went to set(String), the number to set(int)
    const set = (from: string) => calls(index, index.syms.find((s) => s.name === from)!).find((l) => l.sym.name === 'set')!.sym.def.line
    expect([set('loop'), set('ok')]).toEqual([7, 8])
  })

  it('follows Kotlin through extensions, companions, scope functions and inferred types', () => {
    const got = links(
      read({
        'src/main/kotlin/a/User.kt': 'package a\n\ndata class User(val name: String) {\n  fun greet() = "hi $name"\n  companion object { fun of(n: String) = User(n) }\n}\nfun User.shout(): String = greet().uppercase()\n',
        'src/main/kotlin/b/Main.kt': 'package b\n\nimport a.User\nimport a.shout\n\nclass Repo { fun load() = listOf(User.of("a")) }\nclass App(private val repo: Repo) {\n  fun run() {\n    repo.load().map { it.shout() }\n    val u = repo.load().firstOrNull() ?: return\n    u.apply { greet() }\n    helper { u.name }\n  }\n  private fun helper(block: () -> String) = block()\n}\n',
      }),
    )
    for (const want of ['shout > User.greet', 'Repo.load > Companion.of', 'App.run > Repo.load', 'App.run > shout', 'App.run > User.greet', 'App.run > App.helper']) expect(got).toContain(want)
  })

  it('keeps modules with the same names apart', () => {
    const index = read(Object.fromEntries(['one', 'two'].flatMap((m) => [[`${m}/src/main/java/a/Main.java`, 'package a;\nclass Main { void go() { new Job().run(); } }'], [`${m}/src/main/java/a/Job.java`, 'package a;\nclass Job { void run() {} }']])))
    expect(new Set(index.syms.map((s) => s.scip)).size).toBe(index.syms.length)
    for (const s of index.syms.filter((x) => x.name === 'go')) expect(calls(index, s).map((l) => index.files[l.sym.def.file].path.split('/')[0])).toEqual([index.files[s.def.file].path.split('/')[0]])
  })

  it('reads on past code it cannot make sense of', () => {
    const index = read({ 'A.java': 'class A { void ok() { fine(); } void fine() {} void broken( { ', 'B.java': '', 'C.kt': 'class C { fun x() = ' + '('.repeat(4000) + '1' + ')'.repeat(4000) + ' }' })
    expect(index.files).toHaveLength(3)
    expect(links(index).some((l) => /ok > (A\.)?fine/.test(l))).toBe(true)
  })

  it('makes a map of it: routes found, Retrofit calls not mistaken for them', () => {
    const model = buildModel(
      read({
        'src/main/java/a/web/Pets.java': 'package a.web;\nimport a.data.Dogs;\n@RequestMapping("/pets")\nclass Pets {\n  Dogs dogs;\n  @GetMapping("/{id}")\n  Object one(String id) { return dogs.find(id); }\n}',
        'src/main/java/a/data/Dogs.java': 'package a.data;\npublic class Dogs { public Object find(String id) { return null; } }',
        'src/main/java/a/data/Api.java': 'package a.data;\ninterface Api { @GET("topics") Object topics(); }',
      }),
      [],
    )
    expect(model.things.filter((t) => t.kind === 'http').map((t) => t.trigger)).toEqual(['GET /pets/{id}'])
    expect(model.folders.map((f) => [f.name, [...f.to.values()]])).toEqual([['data', []], ['web', [1]]])
  })
})
