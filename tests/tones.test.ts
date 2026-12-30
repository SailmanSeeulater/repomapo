import { describe, expect, it } from 'vitest'
import { asksDatabase, databaseName, holdsData, isDatabase } from '../src/data/databases'
import { buildIndex } from '../src/data/index'
import { calledFor } from '../src/data/jobs'
import { buildModel, type Model } from '../src/data/model'
import { groupsOf } from '../src/data/tones'
import { halvesOn, split } from '../src/views/map/halves'
import { Sky } from '../src/views/map/sky'
import { bandsOf, isAway, saidOf } from '../src/views/ToneKey'

describe('working with a database', () => {
  it('is seen in what is imported', () => {
    for (const [from, path, name] of [
      ['@supabase/supabase-js', 'a.ts', 'Supabase'], ['firebase/firestore', 'a.js', 'Firebase'], ['convex/server', 'a.ts', 'Convex'], ['@prisma/client', 'a.ts', 'Prisma'], ['drizzle-orm/pg-core', 'a.ts', 'Drizzle'], ['mongoose', 'a.js', 'MongoDB'], ['pg', 'a.js', 'PostgreSQL'],
      ['sqlalchemy.orm', 'a.py', 'SQLAlchemy'], ['django.db', 'a.py', 'Django models'], ['psycopg2', 'a.py', 'PostgreSQL'], ['supabase', 'a.py', 'Supabase'],
      ['org.springframework.data.jpa.repository.JpaRepository', 'A.java', 'Spring Data'], ['jakarta.persistence.Entity', 'A.java', 'JPA'], ['androidx.room.Dao', 'A.kt', 'Room'], ['io.github.jan.supabase.createClient', 'A.kt', 'Supabase'],
    ]) expect([isDatabase(from, path), databaseName(from)], from).toEqual([true, name])
    for (const [from, path] of [['react', 'a.ts'], ['pg-boss-ui', 'a.ts'], ['firebase/auth', 'a.ts'], ['django.http', 'a.py'], ['databasesque', 'a.py'], ['org.springframework.web', 'A.java']]) expect(isDatabase(from, path), from).toBe(false)
  })
  it('is seen in what is asked, where the client is one of the repo itself', () => {
    for (const line of [
      "const { data } = await supabase.from('todos').select('*')", "    .from('todos')", "await supabaseAdmin.rpc('match', args)", 'await prisma.user.findMany({ where })', 'await db.insert(users).values(v)', 'return ctx.db.query("messages").collect()',
      "await addDoc(collection(db, 'todos'), todo)", 'const user = await User.findOne({ email })', '    session.add(user)', 'return Article.objects.filter(slug=slug)', 'jdbcTemplate.query(sql, mapper)', 'const q = `SELECT * FROM users`', "  'INSERT INTO users (id) VALUES ($1)',",
    ]) expect(asksDatabase(line), line).toBe(true)
    for (const line of ['Array.from(items)', "Buffer.from('abc', 'utf8')", "const el = root.find('x')", 'select the ones from the list', 'items.filter((x) => x.id)', "import { a } from './from'", 'const update = () => setState(1)', "app.get('/users', list)", 'map.delete(key)', 'items.count()']) expect(asksDatabase(line), line).toBe(false)
  })
  it('is seen in what describes a table', () => {
    for (const line of ['@Entity', 'public interface Users extends JpaRepository<User, Long> {', 'const userSchema = new mongoose.Schema({', "export const users = pgTable('users', {", 'class Article(models.Model):', '    name = db.Column(db.String(64))']) expect(holdsData(line), line).toBe(true)
    for (const line of ['class Article(Page):', 'class User(BaseModel):', 'const table = makeTable()', '@Component']) expect(holdsData(line), line).toBe(false)
  })
})

/** A repo of one function to a file; `calls`: "from > to" by path. */
function repo(files: Record<string, string[]>, calls: string[] = []): Model {
  const paths = Object.keys(files)
  const lines = paths.map((p, i) => [...files[p], `function f${i}() { ${calls.filter((c) => c.startsWith(p + ' > ')).map((c) => `f${paths.indexOf(c.split(' > ')[1])}()`).join('; ')} }`])
  const symbols = paths.map((_, i) => {
    const refs = lines.flatMap((l, f) => (f === i ? [] : [...l.at(-1)!.matchAll(new RegExp(`\\bf${i}\\(`, 'g'))].map((m) => ({ file: f, line: l.length, col: m.index, len: `f${i}`.length }))))
    const n = lines[i].length
    return { id: `f${i}`, name: `f${i}`, kind: 'function', def: { file: i, line: n, col: 9, len: `f${i}`.length }, body: [n, 0, n, lines[i][n - 1].length] as [number, number, number, number], refs }
  })
  return buildModel(buildIndex({ files: paths.map((path, i) => ({ path, lines: lines[i] })), symbols }, 'x'), [])
}
const tones = (m: Model) => Object.fromEntries(m.folders.map((f) => [f.path, f.tone]))

describe('the colours of a repo', () => {
  it('go by what each folder is for, when there is no frontend', () => {
    const m = repo(
      { 'app/routes/a.js': ["const express = require('express')"], 'app/services/a.js': [], 'app/models/a.js': ["const mongoose = require('mongoose')", 'const s = new mongoose.Schema({})'], 'app/utils/a.js': [] },
      ['app/routes/a.js > app/services/a.js', 'app/services/a.js > app/models/a.js', 'app/services/a.js > app/utils/a.js'],
    )
    expect(m.by).toBe('jobs')
    expect(tones(m)).toEqual({ 'app/routes': 'back', 'app/services': 'logic', 'app/models': 'data', 'app/utils': 'helpers' })
    expect(m.key.map((k) => k.name)).toEqual(['Requests', 'Logic', 'Data', 'Helpers'])
    expect(m.database.names).toEqual(['MongoDB'])
  })
  it('give the database its own, next to a frontend and a backend', () => {
    const m = repo({
      'web/Page.tsx': ["import React from 'react'"], 'web/List.tsx': ["import React from 'react'"],
      'server/a.ts': ["import express from 'express'"],
      'store/tables.ts': ["import { pgTable } from 'drizzle-orm/pg-core'", "export const todos = pgTable('todos', {})"],
    }, ['web/Page.tsx > store/tables.ts'])
    expect(m.by).toBe('sides')
    expect(tones(m)).toEqual({ web: 'front', server: 'back', store: 'data' })
    expect(m.key.map((k) => k.name)).toEqual(['Frontend', 'Backend', 'Database'])
  })
  it('are none at all when nothing is clear', () => {
    const m = repo({ 'a/x.ts': [], 'b/x.ts': [], 'c/x.ts': [] }, ['a/x.ts > b/x.ts', 'b/x.ts > c/x.ts'])
    expect([m.by, m.key, Object.values(tones(m))]).toEqual([null, [], [null, null, null]])
  })
  it('read what folders are called', () => {
    expect(['src/controllers', 'src/Repository', 'x/hooks', 'x/services', 'lib/utils', 'src/banana', 'src/api'].map(calledFor)).toEqual(['requests', 'data', 'screens', 'logic', 'helpers', null, null])
  })
})

describe('a folder about one thing in the app', () => {
  const java = (name: string, ...lines: string[]) => [...lines, '', `class ${name} {}`]
  const m = repo({
    'src/owner/OwnerController.java': java('A', 'import org.springframework.web.bind.annotation.GetMapping;'), 'src/owner/PetController.java': java('B'), 'src/owner/VisitController.java': java('C'),
    'src/owner/OwnerRepository.java': java('D', 'import org.springframework.data.repository.Repository;'), 'src/owner/PetRepository.java': java('E'), 'src/owner/VisitRepository.java': java('F'),
    'src/vet/VetController.java': java('G'), 'src/vet/NurseController.java': java('H'), 'src/vet/RoomController.java': java('I'),
    'src/vet/VetRepository.java': java('J'), 'src/vet/NurseRepository.java': java('K'), 'src/vet/RoomRepository.java': java('L'),
  })
  it('has a band of colour for each job in it, from what comes in down to the data', () => {
    expect(m.by).toBe('jobs')
    expect(m.folders.find((f) => f.path.endsWith('owner'))!.mix).toEqual([{ tone: 'back', share: 0.5 }, { tone: 'data', share: 0.5 }])
    expect(bandsOf([{ tone: 'back', share: 0.5 }, { tone: 'data', share: 0.5 }])).toEqual([{ tone: 'back', from: 0, to: 0.5 }, { tone: 'data', from: 0.5, to: 1 }])
  })
  it('stands out for each of them', () => {
    const owner = m.folders.find((f) => f.path.endsWith('owner'))!
    expect((['back', 'data', 'front', 'other', null] as const).map((p) => isAway(owner, p))).toEqual([false, false, true, true, false])
    expect(saidOf(owner, m.key)).toBe('requests and data')
  })
})

describe('the likely frontend and backend', () => {
  const guess = (m: Model) => Object.fromEntries(m.folders.map((f) => [f.path, [f.guess.side, f.guess.why]]))
  it('are told from the code, then the name, then who calls it, with the reason', () => {
    const page = ["import React from 'react'"]
    const m = repo(
      { 'app/look/a.tsx': page, 'app/look/b.tsx': page, 'app/look/c.tsx': page, 'app/serve/a.js': ["const express = require('express')"], 'app/api/a.js': [], 'app/words/a.js': [], 'app/odd/a.js': [] },
      ['app/look/a.tsx > app/words/a.js', 'app/look/b.tsx > app/words/a.js', 'app/look/c.tsx > app/words/a.js'],
    )
    expect(guess(m)).toEqual({
      'app/look': ['front', 'Draws what people see'], 'app/serve': ['back', 'Takes in requests'], 'app/api': ['back', 'Named like a backend'],
      'app/words': ['front', 'Mostly called by the frontend'], 'app/odd': [null, 'Nothing points either way'],
    })
  })
  it('each get a part of the map to themselves, also when one is missing', () => {
    const page = ["import React from 'react'"]
    const both = repo({ 'web/a.tsx': page, 'web2/a.tsx': page, 'server/a.js': ["const express = require('express')"], 'odd/a.js': [], 'store/a.js': ["const mongoose = require('mongoose')", 'const s = new mongoose.Schema({})'] })
    const none = repo({ 'odd/a.js': [], 'even/a.js': [] })
    for (const [m, ids] of [[both, ['front', 'between', 'back']], [none, ['front', 'between', 'back']]] as const)
      for (const [land, beside] of [[{ x: 20, y: 148, w: 1240, h: 598 }, true], [{ x: 20, y: 84, w: 335, h: 588 }, false]] as const) {
        const h = halvesOn(split(m.folders, []), land, beside)
        expect(h.zones.map((z) => z.id)).toEqual(ids)
        const sky = new Sky(m.folders.map((f) => ({ path: f.path, size: f.parts.length })), land, undefined, h.places, { within: h.within })
        for (const afloat of [true, false]) {
          sky.step(12, afloat)
          for (const z of h.zones) for (const f of z.folders) {
            const { box } = sky.regions().get(f.path)!
            expect(box.x >= z.box.x - 0.01 && box.y >= z.box.y - 0.01 && box.x + box.w <= z.box.x + z.box.w + 0.01 && box.y + box.h <= z.box.y + z.box.h + 0.01, `${f.path} stays in ${z.id}`).toBe(true)
          }
        }
        expect(sky.settled).toBe(true)
      }
    expect(halvesOn(split(none.folders, []), { x: 0, y: 0, w: 900, h: 600 }, true).zones[0].about).toBe('Nothing here looks like one.')
  })
})

describe('folders that work together', () => {
  const area = (path: string, to: Record<string, number>, size = 10) => ({ path, syms: new Array(size), to: new Map(Object.entries(to)) })
  it('are found from the calls alone', () => {
    expect(groupsOf([area('parse', { ast: 30 }), area('ast', { print: 25 }, 12), area('print', { parse: 9 }), area('dom', { events: 40, ast: 1 }, 9), area('events', { dom: 12 }, 8)])).toEqual([[1, 0, 2], [3, 4]])
  })
  it('are not made up where everything calls everything', () => {
    const all = ['a', 'b', 'c', 'd']
    expect(groupsOf(all.map((p) => area(p, Object.fromEntries(all.filter((q) => q !== p).map((q) => [q, 10])))))).toBeNull()
    expect(groupsOf([area('a', {}), area('b', {})])).toBeNull()
  })
})
