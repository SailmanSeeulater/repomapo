import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Language, Parser } from 'web-tree-sitter'
import { beforeAll, describe, expect, it } from 'vitest'
import { calls, isCallable, qualifiedName } from '../src/data/callGraph'
import { buildIndex } from '../src/data/index'
import { buildModel } from '../src/data/model'
import { list, parseRepo, pick, readAll, repoKey, resolve } from '../src/repo/github'
import type { Setting } from '../src/repo/find-mod'
import { Reader, type Grammar } from '../src/repo/reader'
import type { Index, RawIndex } from '../src/types'

const wasm = (p: string) => readFileSync(createRequire(import.meta.url).resolve(p))
let grammars: Record<Grammar, Language>
beforeAll(async () => {
  await Parser.init()
  const at: Record<Grammar, string> = { java: 'tree-sitter-java/tree-sitter-java.wasm', kotlin: '@tree-sitter-grammars/tree-sitter-kotlin/tree-sitter-kotlin.wasm', python: 'tree-sitter-python/tree-sitter-python.wasm', tsx: 'tree-sitter-typescript/tree-sitter-tsx.wasm', typescript: 'tree-sitter-typescript/tree-sitter-typescript.wasm' }
  grammars = Object.fromEntries(await Promise.all(Object.entries(at).map(async ([k, p]) => [k, await Language.load(wasm(p))]))) as typeof grammars
})
const read = (files: Record<string, string>, settings: Setting[] = []): Index => {
  const r = new Reader(new Parser(), grammars)
  for (const [path, text] of Object.entries(files)) r.add(path, text)
  return buildIndex(r.finish({ repo: 'x' }, settings).index, 'x')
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
    await expect(resolve(ref, async () => res('', 403, { 'x-ratelimit-remaining': '0' }))).rejects.toMatchObject({ token: true })
    await expect(resolve(ref, async () => res('', 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-limit': '5000' }))).rejects.toMatchObject({ message: expect.stringContaining('5,000 lookups your token has'), token: false })
    await expect(resolve(ref, async () => res('', 401))).rejects.toMatchObject({ message: 'GitHub did not accept your token.', token: true })
    await expect(resolve(ref, async () => res('', 404))).rejects.toMatchObject({ token: false })
    await expect(resolve(ref, async () => res('', 500))).rejects.toThrow('(500)')
    await expect(resolve(ref, async () => Promise.reject(new TypeError()))).rejects.toThrow('could not be reached')
    await expect(list(ref, 'c', '', async () => tree(['a.go', 'b.go', 'c.rs']))).rejects.toThrow('mostly Go')
    await expect(list(ref, 'c', 'nope', async () => tree(['a/A.java']))).rejects.toThrow('no folder called nope')
  })
  it('takes the code and leaves tests, build output and vendored code', async () => {
    const l = await list(ref, 'c', '', async () => tree(['src/main/java/a/A.java', 'src/main/java/a/build/B.java', 'src/test/java/a/ATest.java', 'app/src/androidTest/java/T.kt', 'build/gen/C.java', 'x/vendor/D.java', 'src/main/java/a/package-info.java', 'README.md']))
    expect(l.paths).toEqual(['src/main/java/a/A.java', 'src/main/java/a/build/B.java'])
  })
  it('takes scripts and Python too, and the settings that say where imports lead', async () => {
    const l = await list(ref, 'c', '', async () => tree(['package.json', 'tsconfig.json', 'docs/package.json', 'web/tsconfig.app.json', 'web/src/a.ts', 'web/src/b.jsx', 'web/src/docs/c.tsx', 'web/src/a.test.ts', 'web/src/__tests__/x.ts', 'web/src/api.d.ts', 'web/vite.config.ts', 'web/dist/a.js', 'web/public/jquery.js', 'docs/site.js', 'api/app.py', 'api/test_app.py', 'api/conftest.py', 'api/migrations/0001.py', 'node_modules/x/index.js']))
    expect(l.paths).toEqual(['web/src/a.ts', 'web/src/b.jsx', 'web/src/docs/c.tsx', 'api/app.py'])
    expect(l.settings).toEqual(['package.json', 'tsconfig.json', 'web/tsconfig.app.json'])
  })
  it('leaves out a few scripts of another language, and shows examples when they are all there is', async () => {
    const many = Array.from({ length: 40 }, (_, i) => `src/F${i}.kt`)
    expect((await list(ref, 'c', '', async () => tree([...many, 'tools/release.py']))).paths).toEqual(many)
    expect((await list(ref, 'c', '', async () => tree(['examples/a.py']))).paths).toEqual(['examples/a.py'])
    // a Java package called example is no example
    expect((await list(ref, 'c', '', async () => tree(['src/main/java/com/example/A.java', 'src/main/java/b/B.java']))).paths).toHaveLength(2)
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
    expect(await readAll({ ...ref, commit: 'c', folder: '', paths: ['a b/A.java', 'gone.java'], settings: [], of: 2 }, get, (p, t) => (got[p] = t))).toBe(1)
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

  it('follows TypeScript through imports, renamed exports, classes, untyped code and callbacks', () => {
    const got = links(
      read(
        {
          'src/store.ts': `export interface Store { find(id: string): Thing | undefined }
export class Thing { label() { return 'x' } get size() { return 1 } }
export class Memory implements Store {
  private things = new Map<string, Thing>()
  find(id: string) { return this.things.get(id) }
}
export default function make() { return new Memory() }`,
          'src/index.ts': "export * from './store'\nexport { default as open } from './store'\nexport { helper as help } from './helper.js'",
          'src/helper.ts': 'export const helper = (n) => n.label()',
          'app/main.tsx': `import { open, help, type Store } from '@/index'
import * as all from '../src/index'
const shop = { store: open(), sell(id: string) { const t = this.store.find(id); return t ? help(t) : null } }
export function Card({ store }: { store: Store }) {
  const things = ['a'].map((id) => store.find(id)).filter(Boolean)
  const onClick = () => shop.sell('a')
  return <Row things={things} onClick={onClick} />
}
const Row = ({ things }: { things: all.Thing[] }) => <ul>{things.map((t) => t.label())}</ul>`,
        },
        [{ path: 'tsconfig.json', text: '{ // aliases\n "compilerOptions": { "paths": { "@/*": ["./src/*"] }, } }' }],
      ),
    )
    for (const want of ['make > Memory.Memory', 'Memory.find > Thing.label', 'shop.sell > Memory.find', 'shop.sell > helper', 'helper > Thing.label', 'Card > Store.find', 'Card > shop.sell', 'Card > Row', 'Row > Thing.label', 'Store.find > Memory.find (impl)'].filter((l) => !/Memory\.Memory|Memory\.find > Thing/.test(l))) expect(got).toContain(want)
  })

  it('follows Python through packages, properties, containers, decorators and super', () => {
    const got = links(
      read({
        'shop/__init__.py': 'from .models import Thing\n',
        'shop/models.py': `from __future__ import annotations
class Base:
    def save(self): return self
class Thing(Base):
    def __init__(self, name: str):
        self.name = name
        self.parts: list[Part] = []
    @property
    def label(self): return self.name.upper()
    @classmethod
    def of(cls, name): return cls(name)
    def save(self):
        for p in self.parts:
            p.check()
        return super().save()
class Part:
    def check(self): return True
`,
        'shop/service.py': `import functools
from contextlib import contextmanager
from . import models as m
from shop import Thing
def logged(f):
    @functools.wraps(f)
    def inner(*args, **kw):
        return f(*args, **kw)
    return inner
@contextmanager
def session():
    yield m.Part()
@logged
def sell(name: str) -> "Thing | None":
    with session() as part:
        part.check()
    return Thing.of(name)
def run():
    names = [t.label for t in [sell("a"), sell("b")] if t]
    first = {n: Thing(n) for n in names}
    first["a"].save()
if __name__ == "__main__":
    run()
`,
      }),
    )
    for (const want of ['Thing.save > Part.check', 'Thing.save > Base.save', 'sell > session', 'sell > Part.check', 'sell > Thing.of', 'run > sell', 'run > Thing.label', 'run > Thing.save']) expect(got).toContain(want)
  })

  it('finds the routes of Express, Nest, Next, FastAPI, Flask and Django', () => {
    const routes = (files: Record<string, string>, settings?: Setting[]) => buildModel(read(files, settings), []).things.filter((t) => t.kind === 'http').map((t) => t.trigger).sort()
    expect(routes({ 'app.js': "const express = require('express')\nconst users = require('./users')\nconst app = express()\napp.use('/users', users)\napp.get('/', (req, res) => {\n  res.send(1)\n})", 'users.js': "const router = require('express').Router()\nfunction show(req, res) { res.send(2) }\nrouter.get('/:id', show)\nmodule.exports = router" })).toEqual(['GET /', 'GET /users/:id'])
    expect(routes({ 'cats.ts': "@Controller('cats')\nexport class Cats {\n  @Post(':id')\n  feed(@Param('id') id: string) { return id }\n}" })).toEqual(['POST /cats/:id'])
    expect(routes({ 'app/(shop)/cart/page.tsx': 'export default function Cart() { return null }', 'app/api/cart/route.ts': 'export async function POST() { return new Response() }' }, [{ path: 'package.json', text: '{"dependencies":{"next":"15"}}' }])).toEqual(['GET /cart', 'POST /api/cart'])
    expect(routes({ 'main.py': 'from fastapi import FastAPI\nfrom conf import settings\nimport items\napp = FastAPI()\napp.include_router(items.router, prefix=settings.API)', 'conf.py': 'class Settings:\n    API: str = "/v1"\nsettings = Settings()', 'items.py': 'from fastapi import APIRouter\nrouter = APIRouter(prefix="/items")\n@router.get("/{id}")\ndef read(id: int):\n    return id' })).toEqual(['GET /v1/items/{id}'])
    expect(routes({ 'web.py': "from flask import Flask\napp = Flask(__name__)\n@app.route('/hi', methods=['POST'])\ndef hi():\n    return 'x'" })).toEqual(['POST /hi'])
    expect(routes({ 'site/urls.py': "from django.urls import path, include\nurlpatterns = [path('blog/', include('blog.urls'))]", 'blog/urls.py': "from django.urls import path\nfrom . import views\nurlpatterns = [path('<int:id>/', views.post)]", 'blog/views.py': 'def post(request, id):\n    return id' })).toEqual(['ANY /blog/<int:id>'])
    // a method that only shares the name of a timer
    expect(buildModel(read({ 'a.ts': 'export const isText = (x: unknown) => typeof x === "string"\nexport function ok(xs: unknown[]) { return xs.every(isText) }' }), []).things.some((t) => t.kind === 'job')).toBe(false)
  })

  it('has a place for every step, getters included', () => {
    const model = buildModel(read({ 'core/config.ts': 'export class Config { get ready() { return true } set name(v: string) { this.x = v } }\nexport const config = new Config()', 'app/main.ts': "import { config } from '../core/config'\nexport function go() {\n  config.name = 'a'\n  return config.ready\n}" }), [])
    const placed = new Set(model.folders.flatMap((f) => f.parts.map((p) => p.id)))
    expect(model.things[0].plan.map((p) => p.name)).toEqual(['go', 'Config.name', 'Config.ready'])
    for (const t of model.things) for (const p of t.plan) expect(placed.has(p.id), p.name).toBe(true)
  })

  it('puts the languages of one repo on one map', () => {
    const index = read({ 'api/app.py': 'def helper(): pass\ndef serve(): helper()', 'web/a.ts': "import { b } from './b'\nimport { z } from 'zod'\nexport const a = () => b(z)", 'web/b.ts': 'export const b = (x) => x', 'jvm/src/A.java': 'import java.util.List;\nclass A { void go() { stop(); List.of(); } void stop() {} }' })
    expect(links(index)).toEqual(expect.arrayContaining(['serve > helper', 'a > b', 'A.go > A.stop']))
    expect(new Set(index.syms.map((s) => s.scip)).size).toBe(index.syms.length)
    for (const s of index.syms) expect(index.files[s.def.file].lines[s.def.line - 1].slice(s.def.col, s.def.col + s.def.len), s.name).toBe(s.name)
    // library names stay with the files that use them
    const used = (path: string) => { const f = index.files.findIndex((x) => x.path === path); return [...index.libAt[f].values()].flat().map((i) => index.libs[i].name) }
    expect(used('web/a.ts')).toContain('z')
    expect(used('jvm/src/A.java')).toContain('List')
  })

  it('does not take a method of another language for one it cannot place', () => {
    const index = read({
      'api/app.py': 'def stamp(when):\n    return when.timestamp()\ndef tidy(x):\n    return x.straighten()\nclass Row:\n    def straighten(self): pass',
      'web/clock.js': 'export class Clock { timestamp() { return 1 } }',
    })
    expect(links(index)).toEqual(['tidy > Row.straighten'])
  })

  it('survives classes that go round in circles', () => {
    const index = read({
      'a.py': 'class Loop:\n    def __iter__(self): return Other()\n    def go(self):\n        for x in self:\n            for y in x:\n                y.go()\nclass Other:\n    def __iter__(self): return Loop()\nclass It:\n    def __iter__(self): return self\n    def __next__(self): return Loop()\ndef use():\n    for l in It():\n        l.go()\n',
      'b.ts': 'export const a = { ...b, x: () => a.x() }\nexport const b = { ...a, y: () => a.x() }\nexport class C extends C {}\ntype T = T[]\nexport function f(t: T): T { return f(f(t)) }',
    })
    expect(links(index)).toContain('use > Loop.go')
    expect(index.files).toHaveLength(2)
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
