// Turns a repo's own compose setup, as `docker compose config --format json` resolves it, into
// one that runs with tracing on: the OpenTelemetry Java agent in each JVM service, Jaeger beside
// them, and everything made safe to run next to whatever else is on this machine. Pure functions
// only, so they can be tested without Docker: anything that reads files or asks Docker is passed
// in by the caller.

import { isAbsolute, relative, resolve, sep } from 'node:path'

const AGENT = '/otel/opentelemetry-javaagent.jar'
/** The agent loads its own classes: metaspace caps below this stop the JVM at startup. */
const METASPACE_MB = 256
/** What the agent costs in memory, added to a service's mem_limit. */
const AGENT_MB = 256
export const JAEGER_IMAGE = 'jaegertracing/jaeger:2.23.0'
const JAEGER_UI = 16686

/** The compose file a repo keeps at its top, in the order compose itself looks for them. */
export const COMPOSE_FILES = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml']

/**
 * Names a compose run warned or failed about: `unset` were left blank, `required` stopped it.
 * Compose writes these to stderr as it resolves the file.
 */
export function missingVars(stderr) {
  const unset = new Set()
  const required = new Set()
  for (const m of stderr.matchAll(/The \\?"(\w+)\\?" variable is not set/g)) unset.add(m[1])
  for (const m of stderr.matchAll(/required variable (\w+) is missing a value/g)) required.add(m[1])
  return { unset: [...unset], required: [...required] }
}

/**
 * Whether a blank variable should get a throwaway value. Passwords and secrets get one, because a
 * database or a token signer refuses to start without. Keys and tokens for other services stay
 * blank: a made-up API key makes the app call out and fail, where a missing one usually turns the
 * feature off.
 */
export const wantsSecret = (name, required) => required || /PASSWORD|PASSWD|SECRET|(^|_)PASS$|(^|_)PWD$/i.test(name)

// ---- env files ----

/** A YAML scalar as written: a trailing comment and surrounding quotes taken off. */
const scalar = (s) =>
  s
    .replace(/\s+#.*$/, '')
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2')

/** The path of one env_file entry: `.env`, `path: .env` or `{path: .env, required: false}`. */
const envFileEntry = (s) => {
  const v = scalar(s)
  if (v.startsWith('{')) return scalar(/\bpath\s*:\s*([^,}]+)/.exec(v)?.[1] ?? '') || null
  const path = /^path\s*:\s*(.*)$/.exec(v)
  if (path) return scalar(path[1]) || null
  // another key of a long-form entry, like `required: false`
  if (/^\w+\s*:(\s|$)/.test(v)) return null
  return v || null
}

/**
 * The env files a compose file names, as written (relative to the compose file's folder), read
 * from its raw text: `docker compose config` copies their contents into each service's
 * environment without saying which variables came from where, so this has to be found before it
 * resolves. Takes the three forms compose allows: one path, a list of paths, and a list of
 * `{path, required}`, in block or flow style. Files pulled in with include: or extends: are not
 * read, so their env_file entries are not found.
 */
export function envFilePaths(raw) {
  const paths = []
  const lines = raw.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)env_file\s*:(.*)$/.exec(lines[i])
    if (!m) continue
    const indent = m[1].length
    const rest = scalar(m[2])
    if (rest.startsWith('[')) {
      // a flow list: split on the commas that are not inside a {path, required} entry
      const items = rest.replace(/^\[|\]$/g, '').match(/\{[^}]*\}|[^,]+/g) ?? []
      paths.push(...items.map(envFileEntry).filter(Boolean))
    } else if (rest) paths.push(rest)
    else
      for (let j = i + 1; j < lines.length; j++) {
        const line = lines[j]
        if (!line.trim() || /^\s*#/.test(line)) continue
        const at = /^\s*/.exec(line)[0].length
        const item = line.trimStart().startsWith('-')
        // YAML lets a list's dashes sit at the same depth as its key
        if (at < indent || (at === indent && !item)) break
        const p = envFileEntry(line.trimStart().replace(/^-\s*/, ''))
        if (p) paths.push(p)
      }
  }
  return [...new Set(paths)]
}

/**
 * The variable names an env file sets, never their values. A quoted value may run over several
 * lines; those lines are skipped so that none of them is read as a name.
 */
export function envKeys(text) {
  const keys = new Set()
  const lines = text.split(/\r?\n/)
  const closes = (s, q) => (q === '"' ? /(^|[^\\])"/ : /'/).test(s)
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*#/.test(lines[i])) continue
    const m = /^\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*(?:=\s*(.*))?$/.exec(lines[i])
    if (!m) continue
    keys.add(m[1])
    const value = m[2] ?? ''
    const q = value[0]
    if ((q === '"' || q === "'") && !closes(value.slice(1), q)) while (++i < lines.length && !closes(lines[i], q));
  }
  return [...keys]
}

/**
 * Takes the variables that came from env files out of the resolved setup. A repo's env file is
 * often its real .env, with real keys in it, and a recording should never send a real email or
 * reach a real service. A variable stays when its name appears in the compose file itself, since
 * then the compose file sets it (an `environment:` entry wins over env_file, and is resolved
 * without the repo's .env). One named like a password or secret gets a made-up value from
 * `secretFor`, because the program likely will not start without it.
 */
export function withoutEnvFiles(config, keys, raw, secretFor) {
  const out = structuredClone(config)
  const named = (k) => new RegExp(`(^|[^\\w])${k.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}([^\\w]|$)`).test(raw)
  const fromFiles = new Set(keys.filter((k) => !named(k)))
  const left = new Set()
  const filled = new Set()
  for (const s of Object.values(out.services ?? {})) {
    const env = s.environment
    if (!env || typeof env !== 'object' || Array.isArray(env)) continue
    for (const k of Object.keys(env)) {
      if (!fromFiles.has(k)) continue
      if (wantsSecret(k, false)) {
        env[k] = secretFor(k)
        filled.add(k)
      } else {
        delete env[k]
        left.add(k)
      }
    }
  }
  return { config: out, left: [...left], filled: [...filled] }
}

// ---- Dockerfiles ----

/** Dockerfile lines as Docker reads them: continuations joined, comments and blank lines gone. */
function instructions(dockerfile) {
  const out = []
  let line = ''
  for (const raw of dockerfile.split(/\r?\n/)) {
    // a comment line is dropped even in the middle of a continued instruction, as Docker does
    if (/^\s*#/.test(raw)) continue
    if (/\\\s*$/.test(raw)) {
      line += raw.replace(/\\\s*$/, '')
      continue
    }
    line += raw
    if (line.trim()) out.push(line.trim())
    line = ''
  }
  if (line.trim()) out.push(line.trim())
  return out.map((l) => {
    const [, op = '', rest = ''] = /^(\S+)\s*(.*)$/.exec(l) ?? []
    return { op: op.toUpperCase(), rest }
  })
}

/**
 * The words of an instruction's arguments: whitespace splits them, quotes group, a backslash
 * escapes. With `split` false the whole text is one word, with only the quotes and escapes taken
 * out, which is how the legacy `ENV KEY value with spaces` form reads its value.
 */
function words(s, split = true) {
  const out = []
  let cur = ''
  let started = false
  let quote = null
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quote === "'") {
      if (c === "'") quote = null
      else cur += c
    } else if (c === '\\' && i + 1 < s.length) {
      // inside double quotes a backslash only escapes what would otherwise end or expand them
      if (quote === '"' && !'"\\$`'.includes(s[i + 1])) cur += c
      else cur += s[++i]
      started = true
    } else if (quote === '"') {
      if (c === '"') quote = null
      else cur += c
    } else if (c === '"' || c === "'") {
      quote = c
      started = true
    } else if (split && /\s/.test(c)) {
      if (cur || started) out.push(cur)
      cur = ''
      started = false
    } else cur += c
  }
  if (cur || started) out.push(split ? cur : cur.trim())
  return out
}

/** `${X}`, `${X:-default}` and `$X`, from the ARGs declared before the first FROM. */
const expand = (s, args) => s.replace(/\$\{(\w+)(?::?-([^}]*))?\}|\$(\w+)/g, (_, a, fallback, b) => args[a ?? b] || (fallback ?? ''))

/**
 * The stages an image is built through, from the one whose FROM names an outside image to the one
 * the build stops at: `build.target` when it names a stage, else the last. A stage built FROM an
 * earlier stage's alias carries on from it, so the chain follows those back. Each stage is
 * `{ from, alias, lines }`, with FROM's ARGs filled in.
 */
export function stageChain(dockerfile, target) {
  const args = {}
  const stages = []
  for (const { op, rest } of instructions(dockerfile ?? '')) {
    if (op === 'FROM') {
      const w = rest.split(/\s+/).filter((x) => x && !x.startsWith('--'))
      const alias = w[1]?.toUpperCase() === 'AS' && w[2] ? w[2].toLowerCase() : null
      stages.push({ from: expand(w[0] ?? '', args), alias, lines: [] })
    } else if (stages.length) stages.at(-1).lines.push({ op, rest })
    else if (op === 'ARG')
      for (const a of words(rest)) {
        const eq = a.indexOf('=')
        if (eq < 0) args[a] ??= ''
        else args[a.slice(0, eq)] = a.slice(eq + 1)
      }
  }
  if (!stages.length) return []
  const named = target ? stages.findIndex((s) => s.alias === String(target).toLowerCase()) : -1
  let i = named >= 0 ? named : stages.length - 1
  const chain = [stages[i]]
  for (;;) {
    const from = stages[i].from.toLowerCase()
    // FROM can name an earlier stage by its alias or by its number
    const j = /^\d+$/.test(from) && Number(from) < i ? Number(from) : stages.slice(0, i).findLastIndex((s) => s.alias === from)
    if (j < 0) break
    chain.unshift(stages[j])
    i = j
  }
  return chain
}

/** A stage chain from either a chain already resolved or a Dockerfile's text. */
const chainOf = (d) => (typeof d === 'string' ? stageChain(d) : (d ?? []))

/** The variables the image's ENV lines set, through the whole chain: later stages win. */
export function dockerfileEnv(dockerfile) {
  const env = {}
  for (const stage of chainOf(dockerfile))
    for (const { op, rest } of stage.lines) {
      if (op !== 'ENV') continue
      if (/^[A-Za-z_][\w.-]*=/.test(rest))
        for (const pair of words(rest)) {
          const eq = pair.indexOf('=')
          if (eq > 0) env[pair.slice(0, eq)] = pair.slice(eq + 1)
        }
      else {
        const legacy = /^(\S+)\s+(.*)$/.exec(rest)
        if (legacy) env[legacy[1]] = words(legacy[2], false)[0] ?? ''
      }
    }
  return env
}

/** A JVM runs in it: its image, or the image its Dockerfile's chain starts from, is a Java one. */
export function isJvm(service, dockerfile) {
  const java = /\b(openjdk|temurin|corretto|zulu|liberica|jdk|jre|java|graalvm|semeru|microsoft\/openjdk)\b/i
  const chain = chainOf(dockerfile)
  if (chain.length) return java.test(chain[0].from) || chain.some((s) => s.lines.some((l) => (l.op === 'ENTRYPOINT' || l.op === 'CMD') && /\bjava\b/.test(l.rest)))
  return java.test(service.image ?? '')
}

/** JAVA_TOOL_OPTIONS as the image sets it, so the image's own caps are kept. */
export const dockerfileJavaOptions = (dockerfile) => dockerfileEnv(dockerfile).JAVA_TOOL_OPTIONS ?? ''

/** The ports the image says the program listens on, the last stage's first. */
export function exposedPorts(dockerfile) {
  const ports = []
  for (const stage of chainOf(dockerfile).toReversed())
    for (const { op, rest } of stage.lines) if (op === 'EXPOSE') ports.push(...rest.split(/\s+/).map((p) => Number.parseInt(p, 10)).filter(Boolean))
  return [...new Set(ports)]
}

/** The agent first, then the options the image already had, with metaspace raised for the agent. */
export function javaOptions(existing) {
  const raised = (existing ?? '').replace(/-XX:MaxMetaspaceSize=(\d+)([kKmMgG]?)/, (all, n, u) => {
    const mb = Number(n) * ({ k: 1 / 1024, m: 1, g: 1024 }[u.toLowerCase()] ?? 1 / 1048576)
    return mb < METASPACE_MB ? `-XX:MaxMetaspaceSize=${METASPACE_MB}m` : all
  })
  return [`-javaagent:${AGENT}`, raised].filter(Boolean).join(' ').trim()
}

/** Bytes from a compose memory size: 536870912, "512m", "1g". */
export function bytes(size) {
  if (typeof size === 'number') return size
  const m = /^(\d+(?:\.\d+)?)\s*([kmg]?)b?$/i.exec(String(size).trim())
  if (!m) return null
  return Math.round(Number(m[1]) * { '': 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3 }[m[2].toLowerCase()])
}

// ---- ports ----

/** The host port a port entry asks for: its published one (the first of a range), else its own. */
const preferred = (p) => {
  const first = Number.parseInt(String(p.published ?? '').split('-')[0], 10)
  return first || Number(p.target)
}

/**
 * Every host port traced() will ask `port()` for, in order and with repeats, so the caller can
 * find free ones ahead: traced() itself is not async.
 */
export function wantedPorts(config, jvm) {
  const wanted = []
  for (const s of Object.values(config.services ?? {})) for (const p of s.ports ?? []) wanted.push(preferred(p))
  for (const [name, d] of Object.entries(jvm)) if (!config.services?.[name]?.ports?.length) wanted.push(exposedPorts(d)[0] ?? 8080)
  wanted.push(JAEGER_UI)
  return wanted
}

/**
 * Hands out host ports, each once. `free` is the set of wanted ports found free here; `spare` is
 * a list of other free ports, used in order when a wanted port is taken or already handed out (two
 * services that both publish 8080, or a repo with a Jaeger of its own on 16686).
 */
export function portAllocator(free, spare) {
  const used = new Set()
  return (wanted) => {
    const q = free.has(wanted) && !used.has(wanted) ? wanted : spare.find((p) => !used.has(p))
    if (q == null) throw new Error(`ran out of free ports (wanted ${wanted})`)
    used.add(q)
    return q
  }
}

/** The host ports running containers publish, from `docker ps --format '{{.Ports}}'`. */
export function dockerPorts(text) {
  const ports = new Set()
  for (const m of text.matchAll(/:(\d+)(?:-(\d+))?->/g)) {
    const from = Number(m[1])
    const to = Math.min(Number(m[2] ?? m[1]), from + 1000)
    for (let p = from; p <= to; p++) ports.add(p)
  }
  return ports
}

// ---- the traced setup ----

const inside = (dir, path) => {
  const rel = relative(dir, path)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}
const remote = (context) => /^[a-z][\w+.-]*:\/\//i.test(context) || /^git@/.test(context)
const NAMESPACES = ['network_mode', 'pid', 'ipc', 'uts', 'cgroup', 'userns_mode']

/**
 * The compose setup to run. `config` is the resolved JSON; `jvm` maps each service to trace to its
 * image's stage chain (or its Dockerfile's text, or null for one that only names an image).
 * `repoDir` is the repo's folder; `realpath` resolves symlinks, so that a link inside the repo
 * cannot point a bind mount outside it (the identity when not given).
 *
 * - Anything that would reach the machine outside the containers is refused, with an Error that
 *   names the service and the key: privileged, the host's network, process, IPC, UTS, cgroup or
 *   user namespaces, another project's container's namespaces, added capabilities, devices,
 *   unconfined security options, bind mounts and build contexts outside the repo, build options
 *   that reach the host (network host, privileged, entitlements, ssh), secrets and configs read
 *   from files outside the repo, external volumes and networks, volumes with driver options, and
 *   networks other than bridge ones.
 * - Bind mounts inside the repo are kept but made read-only, so the run can read the repo and
 *   never write into it.
 * - Every port is published on 127.0.0.1 only, at a host port `port(wanted)` hands out, even
 *   those the repo left for Docker to publish on all addresses at a random port.
 * - Volumes and networks are named after this project, never the repo's own.
 * - container_name goes, so the containers are this project's own; restart policies go too.
 * - A service built here gets an image name of its own, so the build never overwrites a tag the
 *   repo pulls (a deploy's registry image, say).
 * - Each JVM service gets the agent, its service name, Jaeger as where spans go, and the method
 *   list, when there is one. Jaeger joins every network a traced service is on.
 */
export function traced(config, { project, jvm, agentDir, methods = '', port, repoDir, realpath = (p) => p }) {
  if (!repoDir) throw new Error('traced() needs repoDir, the folder bind mounts must stay in')
  const out = structuredClone(config)
  out.name = project
  const services = out.services ?? {}
  const local = (path) => inside(repoDir, realpath(resolve(repoDir, path)))

  // `config` writes each volume's and network's full name (mordi_postgres_data), which would point
  // this project at the repo's own data, and `down -v` would then delete it. Without the name,
  // compose names them after this project. An external one is shared on purpose: not touched.
  for (const kind of ['volumes', 'networks'])
    for (const [key, v] of Object.entries(out[kind] ?? {})) {
      const what = `the ${kind.slice(0, -1)} ${v?.name ?? key}`
      if (v?.external) throw new Error(`${what} is external, shared with whatever else uses it; recording would write to it`)
      // a local volume with driver options is usually a folder of this machine or a network share
      if (v?.driver_opts && Object.keys(v.driver_opts).length) throw new Error(`${what} sets driver_opts, which can mount a folder of this machine or a network share; recording will not run it`)
      if (kind === 'volumes' && v?.driver && v.driver !== 'local') throw new Error(`${what} uses the ${v.driver} driver, which stores data outside Docker; recording will not run it`)
      // host and macvlan networks put containers on this machine's network or the LAN's, around the 127.0.0.1 ports
      if (kind === 'networks' && v?.driver && v.driver !== 'bridge') throw new Error(`${what} uses the ${v.driver} driver, not a bridge of its own; recording will not run it`)
      if (v) delete v.name
    }
  for (const kind of ['secrets', 'configs'])
    for (const [key, v] of Object.entries(out[kind] ?? {}))
      if (v?.file && !local(v.file)) throw new Error(`the ${kind.slice(0, -1)} ${key} reads ${v.file}, a file outside the repo; recording will not run it`)

  // a namespace shared with container:<name> can stay when the name is one of this project's
  // services, written the way compose understands after container_name is dropped
  const byContainer = new Map(Object.entries(services).flatMap(([n, s]) => [[n, n], ...(s.container_name ? [[s.container_name, n]] : [])]))
  for (const [name, s] of Object.entries(services)) {
    const refuse = (key, why) => {
      throw new Error(`the service ${name} sets ${key} (${why}); recording will not run it`)
    }
    if (s.privileged) refuse('privileged', 'true gives it the whole machine')
    for (const key of NAMESPACES) {
      const v = s[key]
      if (typeof v !== 'string') continue
      if (v === 'host') refuse(key, `host shares this machine's own ${key === 'network_mode' ? 'network, around the 127.0.0.1-only ports' : 'namespace'}`)
      if (v.startsWith('container:')) {
        const other = byContainer.get(v.slice('container:'.length))
        if (!other) refuse(key, `${v} joins a container outside this project`)
        s[key] = `service:${other}`
      }
      if (v.startsWith('service:') && !services[v.slice('service:'.length)]) refuse(key, `${v} names no service of this project`)
    }
    if (s.cap_add?.length) refuse('cap_add', `${s.cap_add.join(', ')} gives it powers over the machine a container does not have`)
    if (s.devices?.length) refuse('devices', "it reaches this machine's hardware")
    const loose = (s.security_opt ?? []).filter((o) => /unconfined|label[:=]disable/i.test(o))
    if (loose.length) refuse('security_opt', `${loose.join(', ')} turns off the walls around the container`)
    s.volumes_from = s.volumes_from?.map((v) => {
      if (!v.startsWith('container:')) return v
      // Keep the access mode, so a mount the repo declared read-only stays read-only.
      const [name, mode] = v.slice('container:'.length).split(':')
      const other = byContainer.get(name)
      if (!other) refuse('volumes_from', `${v} reads the files of a container outside this project`)
      return mode ? `${other}:${mode}` : other
    })
    if (!s.volumes_from) delete s.volumes_from
    for (const v of s.volumes ?? []) {
      if (v.type === 'bind') {
        if (!local(v.source)) refuse('volumes', `${v.source} is a folder of this machine outside the repo`)
        // read-only: the run may read the repo's files but never change them
        v.read_only = true
      } else if (!['volume', 'tmpfs', 'image'].includes(v.type)) refuse('volumes', `a ${v.type} mount reaches outside Docker`)
    }
    if (s.build && typeof s.build === 'object') {
      const b = s.build
      if (b.context && !remote(b.context) && !local(b.context)) refuse('build.context', `${b.context} is outside the repo, and the build can read all of it`)
      for (const [key, c] of Object.entries(b.additional_contexts ?? {})) {
        if (/^(docker-image|service|target):/.test(c) || (remote(c) && !c.startsWith('oci-layout://'))) continue
        if (!local(c.replace(/^oci-layout:\/\//, ''))) refuse(`build.additional_contexts.${key}`, `${c} is outside the repo`)
      }
      if (b.network === 'host') refuse('build.network', "host builds on this machine's own network")
      if (b.privileged) refuse('build.privileged', 'true builds with the whole machine')
      if (b.entitlements?.length) refuse('build.entitlements', `${b.entitlements.join(', ')} lets the build reach the machine`)
      if (b.ssh?.length) refuse('build.ssh', 'it hands the build an SSH key or agent of this machine')
    }
    delete s.container_name
    s.restart = 'no'
    if (s.build) s.image = `${project}-${name}:record`
    // Every entry gets 127.0.0.1 and a port of its own. One with no published port would
    // otherwise be published by Docker on every address at a random port, and a range would
    // take ports no one asked for.
    s.ports = (s.ports ?? []).map((p) => ({ ...p, host_ip: '127.0.0.1', published: String(port(preferred(p))) }))
  }

  // the service whose network a service runs on: itself, or the one its network_mode names
  const owner = (name, seen = new Set()) => {
    const mode = services[name]?.network_mode ?? ''
    if (!mode.startsWith('service:') || seen.has(name)) return name
    seen.add(name)
    return owner(mode.slice('service:'.length), seen)
  }
  const nets = new Set()
  const urls = {}
  for (const [name, d] of Object.entries(jvm)) {
    const s = services[name]
    if (!s) throw new Error(`no service called ${name}`)
    if (s.network_mode === 'none') throw new Error(`the service ${name} has no network (network_mode: none), so it could not send what it traces`)
    const env = (s.environment ??= {})
    Object.assign(env, {
      JAVA_TOOL_OPTIONS: javaOptions(env.JAVA_TOOL_OPTIONS ?? dockerfileJavaOptions(d)),
      OTEL_SERVICE_NAME: name,
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://jaeger:4318',
      OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf',
      // Jaeger takes traces only
      OTEL_METRICS_EXPORTER: 'none',
      OTEL_LOGS_EXPORTER: 'none',
      OTEL_TRACES_SAMPLER: 'always_on',
      OTEL_BSP_SCHEDULE_DELAY: '500',
      OTEL_INSTRUMENTATION_COMMON_CONTROLLER_TELEMETRY_ENABLED: 'true',
      OTEL_INSTRUMENTATION_METHODS_INCLUDE: methods,
    })
    s.volumes = [...(s.volumes ?? []), { type: 'bind', source: agentDir, target: '/otel', read_only: true }]
    const limit = s.mem_limit != null ? bytes(s.mem_limit) : null
    if (limit) s.mem_limit = String(limit + AGENT_MB * 1024 ** 2)
    s.depends_on = Array.isArray(s.depends_on)
      ? [...s.depends_on, 'jaeger']
      : { ...(s.depends_on ?? {}), jaeger: { condition: 'service_started', required: true } }
    // A service on another's network (network_mode service:x) is reached through x's ports and
    // sends its spans over x's networks.
    const host = services[owner(name)]
    for (const n of Object.keys(host.networks ?? { default: null })) nets.add(n)
    // a program no one can reach makes no requests: publish the port it listens on
    const target = exposedPorts(d)[0] ?? 8080
    const listening = host === s ? s.ports[0] : host.ports.find((p) => Number(p.target) === target)
    const entry = listening ?? { mode: 'ingress', target, published: String(port(target)), protocol: 'tcp', host_ip: '127.0.0.1' }
    if (!listening) host.ports.push(entry)
    urls[name] = `http://127.0.0.1:${entry.published}`
  }
  const jaegerPort = port(JAEGER_UI)
  // the network compose makes when a service names none has to be declared once named
  if (nets.has('default') && !out.networks?.default) out.networks = { ...out.networks, default: {} }
  out.services.jaeger = {
    image: JAEGER_IMAGE,
    restart: 'no',
    ports: [{ mode: 'ingress', target: JAEGER_UI, published: String(jaegerPort), protocol: 'tcp', host_ip: '127.0.0.1' }],
    ...(nets.size && { networks: Object.fromEntries([...nets].sort().map((n) => [n, null])) }),
  }
  return { config: out, urls, jaeger: `http://127.0.0.1:${jaegerPort}` }
}
