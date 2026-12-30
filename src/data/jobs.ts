// What each folder is for, in a repo that is not a frontend and a backend: what people see, what
// takes requests, what holds the data, what does the work, and what helps everybody. Read off the
// code first, then off what folders are usually called, then off who calls whom.
import { asksDatabase, databaseName, holdsData, isDatabase, makesClient } from './databases'
import type { Entry } from './flows'
import { fromOf, saidBy } from './sides'
import type { Index, Sym } from '../types'

export type Job = 'screens' | 'requests' | 'logic' | 'data' | 'helpers'
export const JOBS: Record<Job, { name: string; about: string }> = {
  screens: { name: 'Screens', about: 'What people see and touch' },
  requests: { name: 'Requests', about: 'Where work comes in: requests, commands, timers and events' },
  logic: { name: 'Logic', about: 'What does the work in between' },
  data: { name: 'Data', about: 'What the database holds, and the way to it' },
  helpers: { name: 'Helpers', about: 'Small things used all over' },
}

/**
 * Libraries that only code at the door has: web servers, commands, queues, and functions a host runs.
 * Not those that all of an app imports (Flask, Nest, Spring): there the routes themselves tell.
 */
const DOOR_JS = /^(express|fastify|koa|@koa\/|hono|@hono\/|@trpc\/server|@apollo\/server|apollo-server|graphql-yoga|type-graphql|next\/server|firebase-functions|@netlify\/functions|@cloudflare\/workers-types|aws-lambda|@vercel\/node|socket\.io$|ws$|bullmq|bull|agenda|node-cron|inngest|@trigger\.dev|kafkajs|amqplib|passport|celebrate|express-validator|multer)/
const DOOR_PY = /^(fastapi|flask_(restful|restx)|starlette|django\.(urls|views|http|core\.management|shortcuts)|rest_framework|ninja|tornado\.web|aiohttp\.web|sanic|bottle|falcon|litestar|quart|graphene|strawberry|ariadne|celery|rq|dramatiq|huey|apscheduler|discord|telegram|slack_bolt|chalice|mangum)(\.|$)/
const DOOR_JVM = /^(org\.springframework\.(web\.socket|messaging|kafka\.annotation|scheduling\.annotation|graphql|boot\.CommandLineRunner)|jakarta\.(ws\.rs|servlet)|javax\.(ws\.rs|servlet)|io\.ktor\.server|io\.micronaut\.http\.annotation|io\.javalin|io\.vertx\.ext\.web|androidx\.work|com\.amazonaws\.services\.lambda)\b/
/** For commands typed in a terminal. Much else imports these in passing, so the file has to be called like one too. */
const COMMAND = /^(commander|yargs|cac|sade|meow|@oclif\/core|@clack\/prompts|inquirer|argparse|click|typer|fire|picocli|com\.github\.ajalt\.clikt)\b/
const COMMAND_PATH = /(^|\/)(cli|cmd|commands?|bin|scripts?|manage|main|__main__)(\/|\.\w+$)/i
/** Functions a host runs when they are called by address: Supabase, Netlify, Vercel, Cloudflare. */
const DOOR_PATH = /(^|\/)(supabase\/functions|netlify\/functions|api\/.*\/?route\.[jt]s$|pages\/api)\//
const SERVES = /^\s*(Deno\.serve|serve)\(|\bexport\s+(async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b/

/** What folders are called nearly everywhere. "api" and "store" are not here: they are as often one thing as another. */
const CALLED: [Job, RegExp][] = [
  ['screens', /^(components?|pages|screens?|widgets?|layouts?|ui|hooks|composables|activit(y|ies)|fragments?|theme|styles|icons)$/],
  ['requests', /^(controllers?|routes?|routers?|routing|handlers?|endpoints?|resolvers?|middlewares?|commands?|cli|cmd|webhooks?|jobs?|workers?|tasks|cron|schedulers?|listeners?|consumers?|graphql|rest)$/],
  ['data', /^(repositor(y|ies)|repos?|daos?|models?|entit(y|ies)|schemas?|migrations?|db|database|databases|prisma|drizzle|supabase|firebase|firestore|convex|mongo(db)?|persistence|data|data-?sources?|local|queries|crud|orm|sql|seeds?|seeders?)$/],
  ['logic', /^(services?|use-?cases?|domain|core|business|engine|managers?|actions?|providers?|interactors?|processors?|pipelines?)$/],
  ['helpers', /^(utils?|utilities|helpers?|lib|libs|common|shared|support|tools?|exceptions?|errors?|constants?|types?|dtos?|config|configuration|di|validations?|validators?)$/],
]
export const calledFor = (path: string): Job | null => {
  const last = path.toLowerCase().split('/').pop()!
  return CALLED.find(([, r]) => r.test(last))?.[0] ?? null
}

/** What files are called where a folder holds everything about one thing: owner/OwnerController.java, user/user.service.ts, articles/models.py. */
const FILES: [Job, RegExp][] = [
  ['requests', /([a-z]Controller|[a-z]Endpoint)\.(java|kt)$|[a-z]Resource\.java$|[.-](controller|routes?|router|resolver|gateway|handler|middleware)\.[jt]sx?$|(^|\/)(controller|routes?|router|resolvers?|middleware)\.[jt]s$|(^|\/)(views|urls|routes|api|endpoints|viewsets)\.py$/],
  ['data', /([a-z]Repository|[a-z]Dao|[a-z]Entity)\.(java|kt)$|[.-](repository|entity|model|schema)\.[jt]s$|(^|\/)(model|models|schema|repository|queries)\.[jt]s$|(^|\/)(models|managers|crud|repository|queries)\.py$/],
  ['logic', /([a-z]Service|[a-z]ServiceImpl|[a-z]UseCase|[a-z]Manager)\.(java|kt)$|[.-](service|use-?case)\.[jt]s$|(^|\/)(service|services|actions)\.[jt]s$|(^|\/)(services|tasks|backends|signals)\.py$/],
  ['helpers', /([a-z]Utils?|[a-z]Helper|[a-z]Dto|[a-z]Config|[a-z]Exception|[a-z]Validator|[a-z]Formatter|[a-z]Mapper)\.(java|kt)$|[.-](dto|utils?|helpers?|config|interface|types?|decorator|pipe|guard)\.[jt]s$|(^|\/)(utils?|helpers?|config|types|constants)\.[jt]s$|(^|\/)(utils|helpers|serializers|forms|renderers|relations|exceptions|permissions|config|schemas)\.py$/],
]
const fileFor = (path: string): Job | null => FILES.find(([, r]) => r.test(path))?.[0] ?? null

/** What sets an app up or describes it: that is what these are, whatever they import. */
export const SETS_UP = /^(config|configuration|exceptions?|errors?|dtos?|constants?|types?|di)$/

/** TypeORM and its like hand out a repository for each table; elsewhere that is a class of the repo's own. */
const REPOSITORY = /\b\w*[rR]epo(?:sitory)?\.(?:find\w*|save|insert|update|delete|remove|count|query|createQueryBuilder)\(/

/** What each function is for, as far as the code around it says, and the databases the code names, most used first. */
export function jobsOf(index: Index, entries: Entry[]): { of(s: Sym): Job | null; within(s: Sym): Job | null; databases: string[] } {
  const named = new Map<string, number>()
  const starts = entries.filter((e) => e.kind !== 'other' && (e.kind !== 'start' || e.label === 'command'))
  const entry = new Set(starts.map((e) => e.sym.id))
  // a class with routes is all about them; one with a timer in it is mostly something else
  const doors = new Set(starts.filter((e) => e.kind === 'http' || e.kind === 'start').map((e) => e.sym.def.file))
  const files = index.files.map((f, i) => {
    let door = doors.has(i) || DOOR_PATH.test(f.path), imports = false, holds = false, makes = false
    const asks = new Set<number>()
    const tell = /\.py$/.test(f.path) ? DOOR_PY : /\.(java|kt)$/.test(f.path) ? DOOR_JVM : DOOR_JS
    f.lines.forEach((line, n) => {
      if (line.length < 5 || /^\s*(\/\/|\*|\/\*|#)/.test(line)) return
      const from = fromOf(line, f.path)
      if (from) {
        if (isDatabase(from, f.path)) {
          imports = true
          const name = databaseName(from)
          if (name) named.set(name, (named.get(name) ?? 0) + 1)
        }
        door ||= tell.test(from) || (COMMAND.test(from) && COMMAND_PATH.test(f.path))
        return
      }
      if (SERVES.test(line)) door = true
      if (imports && makesClient(line)) makes = true
      if (holdsData(line)) holds = true
      if (asksDatabase(line) || (/\.[jt]s$/.test(f.path) && REPOSITORY.test(line))) asks.add(n + 1)
    })
    // a component that makes its own client is still a component; a small file that does little else is the database's
    return { client: makes && !/\.[jt]sx$/.test(f.path) && f.lines.length < 150 && !doors.has(i), screen: saidBy(f.path, f.lines, false) === 'front', door, holds: holds && (imports || asks.size > 0 || !/\.[jt]sx?$/.test(f.path)), asks }
  })
  const of = (s: Sym): Job | null => {
    const f = files[s.def.file]
    if (f.client) return 'data'
    if (f.screen) return 'screens'
    if (entry.has(s.id)) return 'requests'
    if (f.holds) return 'data'
    if (f.door) return 'requests'
    if (s.body) for (let n = s.body[0]; n <= s.body[2]; n++) if (f.asks.has(n)) return 'data'
    return null
  }
  // inside a folder with some of everything the name of the file goes first: a service that asks the database is a service
  const called = index.files.map((f) => fileFor(f.path))
  const within = (s: Sym) => (files[s.def.file].screen ? 'screens' : called[s.def.file]) ?? of(s)
  return { of, within, databases: [...named].sort((a, b) => b[1] - a[1]).map(([name]) => name) }
}

export interface Ground { path: string; syms: Sym[]; to: Map<string, number> }

/** How much of a folder each job has, the way work goes through it: from what people see down to the data. */
export type Mix = { job: Job; share: number }[]
const DOWN: Job[] = ['screens', 'requests', 'logic', 'data', 'helpers']
/** Null for a folder that is mostly about one thing, or too small to say. */
function mixOf(a: Ground, within: (s: Sym) => Job | null): Mix | null {
  const n = new Map<Job, number>()
  for (const s of a.syms) {
    const j = within(s)
    if (j) n.set(j, (n.get(j) ?? 0) + 1)
  }
  const said = [...n.values()].reduce((x, y) => x + y, 0)
  // slivers are not worth a band
  const shown = DOWN.filter((j) => (n.get(j) ?? 0) >= Math.max(2, said * 0.15)), all = shown.reduce((sum, j) => sum + n.get(j)!, 0)
  const parts = shown.map((job) => ({ job, share: n.get(job)! / all }))
  const telling = parts.filter((p) => p.job !== 'helpers' && p.share >= 0.2)
  return a.syms.length >= 6 && said >= a.syms.length * 0.6 && telling.length >= 2 && Math.max(...parts.map((p) => p.share)) <= 0.75 ? parts : null
}

/**
 * The job of each area; null for one that has none to speak of, and for all of them when that would
 * leave the map nearly all one colour. An area that is about one thing in the app rather than one
 * job has a mix of them as well.
 */
export function areaJobs(areas: Ground[], job: (s: Sym) => Job | null, within: (s: Sym) => Job | null = job): { job: Job | null; mix: Mix | null }[] {
  const said = areas.map((a) => {
    const n: Partial<Record<Job, number>> = {}
    for (const s of a.syms) {
      const j = job(s)
      if (j) n[j] = (n[j] ?? 0) + 1
    }
    const [most, count] = (Object.entries(n) as [Job, number][]).sort((x, y) => y[1] - x[1])[0] ?? [null, 0]
    return { most, share: count / a.syms.length, of: (j: Job) => (n[j] ?? 0) / a.syms.length }
  })
  const callers = areas.map((a) => areas.filter((b) => b !== a && b.to.has(a.path)))
  const out = areas.map((a, i): Job | null => {
    const { most, share, of } = said[i], called = calledFor(a.path)
    const last = a.path.toLowerCase().split('/').pop()!
    if (SETS_UP.test(last) && of('screens') < 0.5 && of('data') < 0.5) return 'helpers'
    // services that ask the database themselves are still services
    if (called === 'logic' && most === 'data') return 'logic'
    if (most && share >= 0.5) return most
    // what it is called counts where the code leaves room for it
    if (called && (called === 'logic' || called === 'helpers' ? share < 0.5 : of(called) >= 0.1 || share < 0.2)) return called
    if (most && share >= 0.35) return most
    const calls = callers[i].reduce((n, b) => n + b.to.get(a.path)!, 0), made = [...a.to.values()].reduce((x, y) => x + y, 0)
    if (callers[i].length >= Math.max(3, areas.length * 0.3) && calls >= made * 2) return 'helpers'
    return callers[i].length || made >= 3 ? 'logic' : null
  })
  const mix = areas.map((a) => mixOf(a, within))
  const all = areas.reduce((n, a) => n + a.syms.length, 0)
  const part = (i: number, j: Job) => mix[i]?.find((m) => m.job === j)?.share ?? (!mix[i] && out[i] === j ? 1 : 0)
  const held = (...jobs: Job[]) => areas.reduce((n, a, i) => n + a.syms.length * jobs.reduce((sum, j) => sum + part(i, j), 0), 0) / all
  const telling = (['screens', 'requests', 'data'] as const).filter((j) => held(j) >= 0.06), rest = held('logic', 'helpers')
  // logic and helpers are what is left over: they only say something next to one of the others
  const tells = telling.length + (rest >= 0.2 ? 1 : 0) >= 2 && telling.length > 0 && rest <= (telling.length > 1 ? 0.75 : 0.65)
  const most = Math.max(...(Object.keys(JOBS) as Job[]).map((j) => held(j)))
  const ok = tells && most <= 0.82 && held('screens', 'requests', 'data') + rest >= 0.7
  return areas.map((_, i) => (ok ? { job: mix[i] ? [...mix[i]].sort((a, b) => b.share - a.share)[0].job : out[i], mix: mix[i] } : { job: null, mix: null }))
}
