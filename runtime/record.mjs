// Records real runs of a repo that has a compose file, on this machine, for the board to replay.
//
//   npm run record -- <repo> [--index public/data/threads.json] [--traffic script.mjs | --for 60]
//                            [--service backend] [--out public/data/runtime.json] [--keep] [--dry-run]
//                            [--force]
//
// It resolves the repo's own compose setup, adds the OpenTelemetry Java agent to each JVM service
// and Jaeger beside them, builds and starts it as a compose project of its own, makes traffic,
// saves what was traced, and takes it all down again: when it ends, fails, or is stopped with
// Ctrl-C, SIGTERM or SIGHUP (--keep leaves it running). When nothing was traced it writes nothing
// and exits with an error, so a good recording is never replaced by an empty one (--force writes it).
//
// Traffic, the first that applies:
//   --traffic <script>  runs it with the program's address as its argument (and in API)
//   --for <seconds>     waits that long while you use the program yourself
//   --index             with nothing else: GETs each route of the index once, as a smoke test
//   otherwise           waits until you press Enter
//
// This builds and runs the repo's code. Only point it at code you are willing to run. What it
// does to keep that contained: the project and its volumes have their own name (repomapo-<repo>);
// every port is published on 127.0.0.1 only; the repo's .env, the variables its env files set
// (unless the compose file names them) and your shell's variables are not passed in, and passwords
// and secrets it needs are made up on the spot; the repo's folders are mounted read-only. It
// refuses a setup that reaches the machine outside its containers: privileged, the host's network
// or other namespaces, added capabilities, devices, unconfined security options, bind mounts,
// build contexts, env files, secrets or configs outside the repo, and external volumes or
// networks. The containers can still reach the internet. runtime/README.md has the full list.

import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import {
  COMPOSE_FILES,
  dockerPorts,
  envFilePaths,
  envKeys,
  isJvm,
  missingVars,
  portAllocator,
  stageChain,
  traced,
  wantedPorts,
  wantsSecret,
  withoutEnvFiles,
} from './lib/compose.mjs'
import { noRuns, readRuns, save } from './lib/recording.mjs'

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
const traffic = opt('--traffic') && resolve(opt('--traffic'))
const seconds = opt('--for')
const say = (s) => console.log(`\x1b[2m›\x1b[0m ${s}`)
const fail = (s) => {
  console.error(`\x1b[31m✗\x1b[0m ${s}`)
  process.exit(1)
}

/**
 * A path with its symlinks resolved, so a link inside the repo that points outside it is seen for
 * what it is. A path that does not exist yet keeps its missing tail on its nearest real folder.
 */
const real = (p) => {
  let head = resolve(p)
  const tail = []
  while (!existsSync(head) && dirname(head) !== head) {
    tail.unshift(basename(head))
    head = dirname(head)
  }
  try {
    return join(realpathSync(head), ...tail)
  } catch {
    return resolve(p)
  }
}
const repoDir = real(repo)
const inRepo = (p) => {
  const rel = relative(repoDir, real(p))
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

const composeFile = opt('--file') ? resolve(repo, opt('--file')) : COMPOSE_FILES.map((f) => join(repo, f)).find(existsSync)
if (!composeFile) fail(`no compose file in ${repo} (looked for ${COMPOSE_FILES.join(', ')}; --file names another)`)
if (!existsSync(join(agentDir, 'opentelemetry-javaagent.jar'))) fail(`no agent in ${agentDir}: see runtime/README.md, step 1`)
if (traffic && !existsSync(traffic)) fail(`no traffic script at ${traffic}`)
if (!flag('--dry-run') && !traffic && !seconds && !indexFile && !process.stdin.isTTY) fail('nothing to make traffic with: pass --traffic, --for or --index')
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
const keepSecrets = () => writeFileSync(secretsFile, JSON.stringify(secrets, null, 2), { mode: 0o600 })

// The empty --env-file does not stop env_file: compose copies those files (often the repo's real
// .env) into each service's environment. Only the names they set are read here, never the values,
// so those variables can be taken out again once the setup is resolved.
const rawCompose = readFileSync(composeFile, 'utf8')
const envFileVars = new Set()
for (const p of envFilePaths(rawCompose)) {
  if (p.includes('$')) fail(`${basename(composeFile)} names the env file ${p} through a variable, which cannot be checked; recording will not run it`)
  const file = resolve(dirname(composeFile), p)
  if (!inRepo(file)) fail(`${basename(composeFile)} reads the env file ${p}, outside the repo; recording will not run it`)
  if (existsSync(file)) for (const k of envKeys(readFileSync(file, 'utf8'))) envFileVars.add(k)
}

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
    keepSecrets()
    continue
  }
  if (r.status !== 0) fail(`docker compose could not read ${composeFile}:\n${r.stderr.trim()}`)
  config = JSON.parse(r.stdout)
  if (Object.keys(secrets).length) say(`made up ${Object.keys(secrets).join(', ')} for this copy (kept in ${secretsFile})`)
  const blank = unset.filter((v) => !(v in secrets))
  if (blank.length) say(`left blank, so what needs them is off: ${blank.join(', ')}`)
  break
}
{
  const before = Object.keys(secrets).length
  const scrubbed = withoutEnvFiles(config, [...envFileVars], rawCompose, (k) => (secrets[k] ??= secret()))
  config = scrubbed.config
  if (Object.keys(secrets).length > before) keepSecrets()
  if (scrubbed.left.length) say(`left out ${scrubbed.left.length} variables from the repo's env files: ${scrubbed.left.join(', ')}`)
  if (scrubbed.filled.length) say(`made up ${scrubbed.filled.join(', ')} in place of the env files' values`)
}

// ---- which services to trace ----

/** The stages a service's image is built through, or null for one that only names an image. */
const chainOf = (s) => {
  if (!s.build) return null
  const b = typeof s.build === 'string' ? { context: s.build } : s.build
  if (b.dockerfile_inline) return stageChain(b.dockerfile_inline, b.target)
  if (!b.context || /^[a-z][\w+.-]*:\/\//i.test(b.context)) return null
  const file = resolve(b.context, b.dockerfile || 'Dockerfile')
  return existsSync(file) ? stageChain(readFileSync(file, 'utf8'), b.target) : null
}
const named = opts('--service')
const pick = named.length ? named : Object.entries(config.services).filter(([, s]) => isJvm(s, chainOf(s))).map(([n]) => n)
if (!pick.length) fail(`found no JVM service in ${basename(composeFile)}. Name one with --service; only the Java agent is wired up so far.`)
for (const n of pick) if (!config.services[n]) fail(`${basename(composeFile)} has no service called ${n}`)
const jvm = Object.fromEntries(pick.map((n) => [n, chainOf(config.services[n])]))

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
//
// A port counts as free only when nothing listens on it on any address, and no running container
// publishes it: Docker Desktop holds a container's ports in its own VM, where a test bind on this
// machine might not see them.
const ps = spawnSync('docker', ['ps', '--format', '{{.Ports}}'], { env: base, encoding: 'utf8' })
const busy = ps.status === 0 ? dockerPorts(ps.stdout) : new Set()
const bindable = (p, host) =>
  new Promise((ok) => {
    const srv = createServer()
    // a machine with no IPv6 cannot bind :: at all, which says nothing about the port
    srv.once('error', (e) => ok(host === '::' && (e.code === 'EAFNOSUPPORT' || e.code === 'EADDRNOTAVAIL')))
    srv.listen({ port: p, host, ipv6Only: host === '::', exclusive: true }, () => srv.close(() => ok(true)))
  })
const isFree = async (p) => !busy.has(p) && (await bindable(p, '127.0.0.1')) && (await bindable(p, '0.0.0.0')) && (await bindable(p, '::'))
const wanted = wantedPorts(config, jvm)
const free = new Set()
for (const p of new Set(wanted)) if (await isFree(p)) free.add(p)
// enough spares for every request to move, none of them a number the setup itself asks for
const spare = []
for (let p = 20000; spare.length < wanted.length && p < 65536; p++) if (!wanted.includes(p) && (await isFree(p))) spare.push(p)

let plan
try {
  plan = traced(config, { project, jvm, agentDir, methods, port: portAllocator(free, spare), repoDir, realpath: real })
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
let started = false
let down = false
const takeDown = () => {
  if (!started || down || flag('--keep')) return
  down = true
  say('taking it down')
  compose(['down', '-v', '--remove-orphans'], { stdio: 'ignore' })
}
// Stopped from outside (Ctrl-C, a closed terminal, kill): take it down, then exit as that signal would.
for (const [signal, code] of Object.entries({ SIGINT: 130, SIGTERM: 143, SIGHUP: 129 }))
  process.on(signal, () => {
    takeDown()
    process.exit(code)
  })
const stop = (s) => {
  throw new Error(s)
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
      const states = (ps.stdout ?? '').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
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

// Everything from the first `up` on is in here, so that any way out of it takes the project down.
try {
  console.log(`\nBuilding and starting ${pick.join(', ')} from ${repo}, as compose project ${project}.`)
  started = true
  if (compose(['up', '-d', '--build', ...pick]).status !== 0) stop('docker compose up failed')

  const target = plan.urls[pick[0]]
  say(`waiting for ${pick[0]} to answer at ${target}`)
  const since = Date.now()
  if (!(await ready(target, Number(opt('--timeout') ?? 300)))) stop(`${pick[0]} did not start (the log above, if it stopped)`)
  say(`${pick[0]} is up after ${Math.round((Date.now() - since) / 1000)} s`)

  // ---- traffic ----

  if (traffic) {
    say(`traffic: ${traffic} ${target}`)
    const node = /\.[cm]?js$/.test(traffic)
    const ended = await new Promise((ok, no) =>
      spawn(node ? process.execPath : traffic, node ? [traffic, target] : [target], { stdio: 'inherit', env: { ...process.env, API: target } })
        .once('error', (e) =>
          no(new Error(`could not run the traffic script ${traffic}: ${e.message}${e.code === 'EACCES' ? ' (it is not executable: chmod +x it, or use a .js or .mjs file, which runs with node)' : ''}`)),
        )
        .once('exit', (code, signal) => ok(signal ?? code)),
    )
    if (ended) say(`the traffic script ended with ${ended}; saving what was traced anyway`)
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
  } else {
    console.log(`\nUse it now: ${target}. Press Enter when you are done.`)
    await new Promise((ok) => {
      const rl = createInterface({ input: process.stdin })
      rl.once('line', () => {
        rl.close()
        ok()
      })
      // readline takes Ctrl-C for itself, so it would never reach the handler above
      rl.once('SIGINT', () => process.emit('SIGINT'))
    })
  }

  // ---- save ----

  await new Promise((r) => setTimeout(r, 2500)) // the agent sends spans every 500 ms
  const runs = await readRuns(plan.jaeger, pick, since - 60e3)
  if (flag('--keep')) console.log(`Still running (compose project ${project}): ${target}, traces at ${plan.jaeger}. Stop it with:\n  docker compose -p ${project} down -v`)
  const empty = noRuns(runs, pick, plan.jaeger)
  if (empty && !flag('--force')) stop(empty)
  mkdirSync(dirname(out), { recursive: true })
  console.log(`\n\x1b[32m✓\x1b[0m wrote ${out}: ${save(runs, out)}`)
} catch (e) {
  console.error(`\x1b[31m✗\x1b[0m ${e.message}`)
  process.exitCode = 1
} finally {
  takeDown()
}
