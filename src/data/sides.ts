// Which side of the app a file is on: what people see and touch, or what answers it. Read off what
// the code itself says (what it imports, the browser it talks to, the requests it takes), then
// passed on along the calls. A file that says nothing either way stays unmarked: no guessing.
import { calls } from './callGraph'
import { isTestPath } from './index'
import type { Index } from '../types'

export type Side = 'front' | 'back'
export const SIDES: Record<Side, string> = { front: 'Frontend', back: 'Backend' }

const FRONT_JS = /^(react(-dom|-native|-router(-dom)?|-redux|-hook-form|-query)?|next\/(link|image|navigation|router|font|dynamic)|preact|vue|vue-router|pinia|svelte|solid-js|@angular\/(core|common|router|forms|platform-browser)|jquery|lit|expo|three|d3|zustand|jotai|swiper|@(radix-ui|mui|chakra-ui|headlessui|emotion|mantine|react-three|testing-library|expo|react-navigation|tanstack\/(react|vue|svelte|solid)-[\w-]+))(\/|$)/
const BACK_JS = /^(express|fastify|koa|hono|@hono\/(node-server|zod-validator)|@nestjs|@trpc\/server|@apollo\/server|apollo-server[\w-]*|next\/(server|headers)|next-auth|@auth\/core|@prisma\/client|prisma|drizzle-orm|typeorm|@mikro-orm|sequelize|mongoose|mongodb|knex|kysely|pg|postgres|mysql2?|better-sqlite3|sqlite3|redis|ioredis|bullmq|amqplib|kafkajs|nodemailer|bcrypt(js)?|jsonwebtoken|passport[\w-]*|multer|cors|helmet|body-parser|server-only|@aws-sdk|firebase-admin)(\/|$)/
const FRONT_JVM = /^(androidx?\.(compose|activity|fragment|appcompat|recyclerview|navigation|lifecycle|constraintlayout|material|app|view|widget|content)|com\.google\.android\.material|javafx|javax\.swing|java\.awt|org\.jetbrains\.compose|kotlinx\.browser|org\.w3c\.dom\.html)\b/
const BACK_JVM = /^(org\.springframework|jakarta\.(servlet|persistence|ws|inject|enterprise|transaction|ejb)|javax\.(servlet|persistence|ws|ejb|transaction)|io\.ktor\.server|io\.micronaut|io\.quarkus|io\.javalin|io\.vertx|java\.sql|javax\.sql|org\.hibernate|org\.jooq|org\.jetbrains\.exposed|org\.apache\.(kafka|tomcat|catalina)|com\.sun\.net\.httpserver)\b/
const FRONT_PY = /^(tkinter|PyQt\d|PySide\d|kivy|streamlit|gradio|nicegui|textual|pygame|wx)(\.|$)/
const BACK_PY = /^(django|flask(_\w+)?|fastapi|starlette|rest_framework|tornado|aiohttp\.web|sanic|bottle|falcon|pyramid|litestar|quart|sqlalchemy|sqlmodel|alembic|psycopg2?|asyncpg|pymongo|redis|celery|rq|dramatiq|uvicorn|gunicorn|peewee|tortoise)(\.|$)/
/** Things only a page has. */
const PAGE = /(^|[^\w.$'"`/])(document\.(querySelector|getElementById|createElement|body|documentElement|addEventListener|cookie|title|activeElement)|window\.(\w+)|(local|session)Storage\.\w+|navigator\.(clipboard|serviceWorker|userAgent))/
/** Build scripts and other tools are on neither side: reading files is not serving them. */
const TOOL = /^(scripts|tools|tooling|bin|codemods?)\/|\/(scripts|codemods?|eslint-plugin[\w-]*)\//
/** Folders that are named for a side. "client" and "api" are not here: both sides have those. */
const NAMED: [Side, RegExp][] = [['front', /(^|\/)(frontend|front-end|webapp|components|hooks)\//i], ['back', /(^|\/)(backend|back-end|server)\//i]]

const JS = /\.[mc]?[jt]sx?$/, PY = /\.py$/, JVM = /\.(java|kt)$/
const FROM = /^\s*(?:import|export)\b.*?\bfrom\s*['"]([^'"]+)['"]|^\s*\}\s*from\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]|\brequire\(\s*['"]([^'"]+)['"]\s*\)/

/** What a line imports from, if it does. */
export function fromOf(line: string, path: string): string | null {
  if (PY.test(path)) return /^\s*(?:from|import)\s+([\w.]+)/.exec(line)?.[1] ?? null
  if (JVM.test(path)) return /^\s*import\s+(?:static\s+)?([\w.]+)/.exec(line)?.[1] ?? null
  if (!line.includes('from') && !line.includes('import') && !line.includes('require')) return null
  const m = /^\s*import type\b/.test(line) ? null : FROM.exec(line)
  return m && (m[1] ?? m[2] ?? m[3] ?? m[4])
}

/** What a file says of itself, on its own. */
export function saidBy(path: string, lines: string[], takesRequests: boolean): Side | null {
  let front = 0, back = takesRequests ? 2 : 0
  if (JS.test(path)) {
    let page = 0
    for (const line of lines) {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue
      if (/^\s*['"]use client['"]/.test(line)) return 'front'
      if (/^\s*['"]use server['"]/.test(line)) return 'back'
      const m = /^\s*import type\b/.test(line) ? null : FROM.exec(line), from = m && (m[1] ?? m[2] ?? m[3] ?? m[4])
      if (from) {
        if (FRONT_JS.test(from)) front += 2
        else if (BACK_JS.test(from)) back += 2
      } else if (PAGE.test(line)) page++
    }
    // one look at `window` is how a library finds out where it is
    if (page > 1) front += 2
    if (/\.[jt]sx$/.test(path)) front += 3
  } else {
    const [f, b, is] = PY.test(path) ? [FRONT_PY, BACK_PY, /^\s*(?:from|import)\s+([\w.]+)/] : [FRONT_JVM, BACK_JVM, /^\s*import\s+(?:static\s+)?([\w.]+)/]
    for (const line of lines) {
      const from = is.exec(line)?.[1]
      if (from && f.test(from)) front += 2
      else if (from && b.test(from)) back += 2
    }
  }
  return front > back ? 'front' : back > front ? 'back' : null
}

/** The side of each file, by its number; null where nothing tells. `own`: only what the file itself says. */
export function sidesOf(index: Index): { side: (Side | null)[]; own: (Side | null)[] } {
  const n = index.files.length, test = index.files.map((f) => isTestPath(f.path) || TOOL.test(f.path))
  const doors = new Set(index.syms.filter((s) => s.on?.[0] === 'http').map((s) => s.def.file))
  const said = index.files.map((f, i) => (test[i] ? null : saidBy(f.path, f.lines, doors.has(i))))
  const side = said.map((s, i) => s ?? NAMED.find(([, r]) => r.test(index.files[i].path))?.[0] ?? null)
  // who uses whom, between files
  const users = Array.from({ length: n }, () => new Set<number>()), uses = Array.from({ length: n }, () => new Set<number>())
  for (const s of index.syms)
    for (const l of calls(index, s)) {
      const a = s.def.file, b = l.sym.def.file
      if (a !== b && !test[a] && !test[b]) users[b].add(a), uses[a].add(b)
    }
  /** What all of them that say anything agree on. */
  const agreed = (of: Set<number>) => {
    const all = new Set([...of].map((i) => side[i]).filter(Boolean))
    return all.size === 1 ? [...all][0]! : null
  }
  // code that only pages use is part of the pages; what works with their parts is too. The other
  // side does not go by what it uses: a client library shares code with the server it talks to
  for (const next of [users, uses])
    for (let round = 0; round < 6; round++) {
      const found = side.map((s, i) => {
        const a = s || test[i] ? s : agreed(next[i])
        return next === uses && !s && a === 'back' ? null : a
      })
      if (found.every((s, i) => s === side[i])) break
      found.forEach((s, i) => (side[i] = s))
    }
  // a language that is only ever on one side here: the rest of it is there too
  for (const lang of [PY, JVM]) {
    const mine = index.files.map((f, i) => (lang.test(f.path) && !test[i] ? i : -1)).filter((i) => i >= 0)
    const only = new Set(mine.map((i) => said[i]).filter(Boolean))
    if (only.size === 1) for (const i of mine) side[i] ??= [...only][0]!
  }
  // there is nothing to weigh in a language that is only on one side
  return { side, own: said.map((s, i) => s ?? (JS.test(index.files[i].path) ? null : side[i])) }
}

/**
 * The side of each area, by the functions in it. One that is not clearly on a side is null, and so
 * are all of them unless the repo has both: colour that is the same everywhere says nothing.
 */
export function areaSides(areas: { files: number[] }[], side: (Side | null)[]): (Side | null)[] {
  const share = areas.map(({ files }) => {
    const n = { front: 0, back: 0 }
    for (const f of files) if (side[f]) n[side[f]!]++
    return { ...n, all: files.length }
  })
  const out = share.map((n): Side | null => (n.front >= n.all * 0.7 && n.back <= n.all * 0.15 ? 'front' : n.back >= n.all * 0.7 && n.front <= n.all * 0.15 ? 'back' : null))
  const all = share.reduce((sum, n) => sum + n.all, 0)
  const held = (s: Side) => share.reduce((sum, n, i) => sum + (out[i] === s ? n.all : 0), 0)
  // both have to be there, and between them say something about most of the code
  const both = Math.min(held('front'), held('back')) >= all * 0.03 && held('front') + held('back') >= all * 0.6
  return both ? out : out.map(() => null)
}
