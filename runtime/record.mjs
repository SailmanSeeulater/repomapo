// Records real runs of a repo that has a compose file, on this machine, for the board to replay.
//
//   npm run record -- <repo> [--index public/data/threads.json] [--traffic script.mjs | --for 60]
//                            [--service backend] [--out public/data/runtime.json] [--keep] [--dry-run]
//
// It resolves the repo's own compose setup, adds the OpenTelemetry Java agent to each JVM service
// and Jaeger beside them, builds and starts it as a compose project of its own, makes traffic,
// saves what was traced, and takes it all down again.
//
// Traffic, the first that applies:
//   --traffic <script>  runs it with the program's address as its argument (and in API)
//   --for <seconds>     waits that long while you use the program yourself
//   --index             with nothing else: GETs each route of the index once, as a smoke test
//   otherwise           waits until you press Enter
//
// This builds and runs the repo's code. Only point it at code you are willing to run. What it
// does to keep that contained: the project and its volumes have their own name (repomapo-<repo>),
// every port is published on 127.0.0.1 only, the repo's .env and your shell's variables are not
// passed in, and passwords and secrets it needs are made up on the spot.

import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { basename, dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { COMPOSE_FILES, exposedPorts, isJvm, missingVars, traced, wantsSecret } from './lib/compose.mjs'
import { readRuns, save } from './lib/recording.mjs'

const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..')
const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const opts = (name) => args.flatMap((a, i) => (a === name ? [args[i + 1]] : []))
const VALUED = ['--index', '--traffic', '--for', '--service', '--out', '--file', '--timeout']
const repoArg = args.find((a, i) => !a.startsWith('--') && !VALUED.includes(args[i - 1]))
if (!repoArg || flag('--help')) {
  console.log(readFileSync(new URL(import.meta.url), 'utf8').split('\n\n')[0].replace(/^\/\/ ?/gm, ''))
  process.exit(repoArg ? 0 : 1)
}

const repo = resolve(repoArg)
const name = basename(repo).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const project = `repomapo-${name}`
const work = join(ROOT, '.cache', 'record', name)
const agentDir = join(ROOT, '.cache', 'otel')
const out = resolve(opt('--out') ?? join(ROOT, 'public', 'data', 'runtime.json'))
const indexFile = opt('--index')
const say = (s) => console.log(`\x1b[2m›\x1b[0m ${s}`)
const fail = (s) => {
  console.error(`\x1b[31m✗\x1b[0m ${s}`)
  process.exit(1)
}

const composeFile = opt('--file') ? resolve(repo, opt('--file')) : COMPOSE_FILES.map((f) => join(repo, f)).find(existsSync)
if (!composeFile) fail(`no compose file in ${repo} (looked for ${COMPOSE_FILES.join(', ')}; --file names another)`)
if (!existsSync(join(agentDir, 'opentelemetry-javaagent.jar'))) fail(`no agent in ${agentDir}: see runtime/README.md, step 1`)
mkdirSync(work, { recursive: true })

// ---- the repo's compose setup, resolved, with nothing from here leaking in ----

// Only what Docker itself needs. The repo's .env is swapped for an empty file: a repo of your
// own may keep real keys there, and a recording should never send a real email.
const EMPTY = join(work, 'empty.env')
writeFileSync(EMPTY, '')
const base = Object.fromEntries(['PATH', 'HOME', 'DOCKER_HOST', 'DOCKER_CONFIG', 'DOCKER_CONTEXT', 'TMPDIR'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]))
const secretsFile = join(work, 'secrets.json')
const secrets = existsSync(secretsFile) ? JSON.parse(readFileSync(secretsFile, 'utf8')) : {}
// 64 hex digits: long enough for any signing key, and valid base64 too, for those that decode it
const secret = () => randomBytes(32).toString('hex')

let config
for (let pass = 0; ; pass++) {
  const r = spawnSync('docker', ['compose', '--project-directory', dirname(composeFile), '-f', composeFile, '--env-file', EMPTY, 'config', '--format', 'json'], {
    env: { ...base, ...secrets },
    encoding: 'utf8',
    maxBuffer: 64 << 20,
  })
  if (r.error) fail(`could not run docker: ${r.error.message}`)
  const { unset, required } = missingVars(r.stderr)
  const fill = [...required.map((v) => [v, true]), ...unset.map((v) => [v, false])].filter(([v, req]) => !(v in secrets) && wantsSecret(v, req))
  if (fill.length && pass < 3) {
    for (const [v] of fill) secrets[v] = secret()
    writeFileSync(secretsFile, JSON.stringify(secrets, null, 2), { mode: 0o600 })
    continue
  }
  if (r.status !== 0) fail(`docker compose could not read ${composeFile}:\n${r.stderr.trim()}`)
  config = JSON.parse(r.stdout)
  if (Object.keys(secrets).length) say(`made up ${Object.keys(secrets).join(', ')} for this copy (kept in ${secretsFile})`)
  const blank = unset.filter((v) => !(v in secrets))
  if (blank.length) say(`left blank, so what needs them is off: ${blank.join(', ')}`)
  break
}

// ---- which services to trace ----

const dockerfileOf = (s) => {
  if (!s.build) return null
  const context = typeof s.build === 'string' ? s.build : s.build.context
  const file = resolve(context, (typeof s.build === 'object' && s.build.dockerfile) || 'Dockerfile')
  return existsSync(file) ? readFileSync(file, 'utf8') : null
}
const named = opts('--service')
const pick = named.length ? named : Object.entries(config.services).filter(([, s]) => isJvm(s, dockerfileOf(s))).map(([n]) => n)
if (!pick.length) fail(`found no JVM service in ${basename(composeFile)}. Name one with --service; only the Java agent is wired up so far.`)
for (const n of pick) if (!config.services[n]) fail(`${basename(composeFile)} has no service called ${n}`)
const jvm = Object.fromEntries(pick.map((n) => [n, dockerfileOf(config.services[n])]))

// ---- the method list, from the index ----

let methods = ''
let raw = null
if (indexFile) {
  raw = JSON.parse(readFileSync(resolve(indexFile), 'utf8'))
  const { methodsInclude } = await import('./methods.mjs')
  const m = methodsInclude(raw)
  methods = m.include
  say(`tracing ${m.methods} methods in ${m.classes} classes from the index, as well as requests, SQL and framework calls`)
} else say('no --index: requests, SQL and framework calls are traced, the methods in between are not')

// ---- free ports ----

// Each port the setup publishes keeps its number when that is free here, and moves when it is not
// (a copy of the program already running, say). Found ahead, because traced() is not async.
const taken = new Set()
const free = (p) =>
  new Promise((ok) => {
    const srv = createServer()
    srv.once('error', () => ok(false))
    srv.listen(p, '127.0.0.1', () => srv.close(() => ok(true)))
  })
const wanted = new Set()
for (const s of Object.values(config.services)) for (const p of s.ports ?? []) if (p.published) wanted.add(Number(p.published))
for (const d of Object.values(jvm)) wanted.add(exposedPorts(d)[0] ?? 8080)
wanted.add(16686)
const portFor = new Map()
for (const p of wanted) {
  let q = p
  while (taken.has(q) || !(await free(q))) q = q < 20000 ? 20000 + (q % 1000) : q + 1
  taken.add(q)
  portFor.set(p, q)
}
const port = (p) => {
  if (portFor.has(p)) return portFor.get(p)
  let q = 20000 + (p % 1000)
  while (taken.has(q)) q++
  taken.add(q)
  return q
}

let plan
try {
  plan = traced(config, { project, jvm, agentDir, methods, port })
} catch (e) {
  fail(e.message)
}
const file = join(work, 'compose.json')
writeFileSync(file, JSON.stringify(plan.config, null, 2), { mode: 0o600 })
say(`compose setup: ${file}`)
for (const [n, url] of Object.entries(plan.urls)) say(`${n} will answer at ${url}`)
say(`Jaeger will be at ${plan.jaeger}`)
if (flag('--dry-run')) process.exit(0)

// ---- run it ----

const compose = (cmd, opts = {}) => spawnSync('docker', ['compose', '-p', project, '-f', file, ...cmd], { env: base, stdio: 'inherit', ...opts })
let down = false
const takeDown = () => {
  if (down || flag('--keep')) return
  down = true
  say('taking it down')
  compose(['down', '-v', '--remove-orphans'], { stdio: 'ignore' })
}
process.on('SIGINT', () => {
  takeDown()
  process.exit(130)
})

console.log(`\nBuilding and starting ${pick.join(', ')} from ${repo}, as compose project ${project}.`)
if (compose(['up', '-d', '--build', ...pick]).status !== 0) {
  takeDown()
  fail('docker compose up failed')
}

// ready when it answers at all: any status means the server is listening
const ready = async (url, seconds) => {
  const until = Date.now() + seconds * 1000
  while (Date.now() < until) {
    try {
      await fetch(url, { signal: AbortSignal.timeout(2000) })
      return true
    } catch {
      const ps = spawnSync('docker', ['compose', '-p', project, '-f', file, 'ps', '-a', '--format', 'json', ...pick], { env: base, encoding: 'utf8' })
      const states = ps.stdout.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
      const dead = states.find((s) => s.State === 'exited')
      if (dead) {
        compose(['logs', '--tail', '40', dead.Service])
        return false
      }
      await new Promise((r) => setTimeout(r, 1500))
    }
  }
  return false
}
const target = plan.urls[pick[0]]
say(`waiting for ${pick[0]} to answer at ${target}`)
const since = Date.now()
if (!(await ready(target, Number(opt('--timeout') ?? 300)))) {
  takeDown()
  fail(`${pick[0]} did not start (the log above, if it stopped)`)
}
say(`${pick[0]} is up after ${Math.round((Date.now() - since) / 1000)} s`)

// ---- traffic ----

const traffic = opt('--traffic')
const seconds = opt('--for')
if (traffic) {
  say(`traffic: ${traffic} ${target}`)
  const script = resolve(traffic)
  const node = /\.[cm]?js$/.test(script)
  await new Promise((ok) => spawn(node ? process.execPath : script, node ? [script, target] : [target], { stdio: 'inherit', env: { ...process.env, API: target } }).on('exit', ok))
} else if (seconds) {
  console.log(`\nUse it now: ${target}. Recording for ${seconds} s.`)
  await new Promise((r) => setTimeout(r, Number(seconds) * 1000))
} else if (raw) {
  const { routes } = await import('./lib/routes.mjs')
  const gets = routes(raw).filter((r) => r.startsWith('GET '))
  say(`no traffic script: a GET to each of ${gets.length} routes, with 1 for each {parameter}`)
  const tally = new Map()
  for (const r of gets) {
    const path = r.slice(4).replace(/\{[^}]+\}/g, '1')
    const status = await fetch(target + path, { signal: AbortSignal.timeout(10_000) }).then((x) => x.status, () => 'error')
    tally.set(status, (tally.get(status) ?? 0) + 1)
  }
  say(`answers: ${[...tally].map(([s, n]) => `${n} × ${s}`).join(', ')}`)
  const shut = (tally.get(401) ?? 0) + (tally.get(403) ?? 0)
  if (shut > gets.length / 2)
    say(`most were turned away before reaching the code (401/403): signed out, a request stops at the auth check. For real flows, sign in from a --traffic script, or use it yourself with --for`)
} else if (process.stdin.isTTY) {
  console.log(`\nUse it now: ${target}. Press Enter when you are done.`)
  await new Promise((ok) => createInterface({ input: process.stdin }).once('line', ok))
} else {
  takeDown()
  fail('nothing to make traffic with: pass --traffic, --for or --index')
}

// ---- save ----

await new Promise((r) => setTimeout(r, 2500)) // the agent sends spans every 500 ms
const runs = await readRuns(plan.jaeger, pick, since - 60e3)
mkdirSync(dirname(out), { recursive: true })
console.log(`\n\x1b[32m✓\x1b[0m wrote ${out}: ${save(runs, out)}`)
if (flag('--keep')) console.log(`Still running (compose project ${project}): ${target}, traces at ${plan.jaeger}. Stop it with:\n  docker compose -p ${project} down -v`)
takeDown()
