// Turns a repo's own compose setup, as `docker compose config --format json` resolves it, into
// one that runs with tracing on: the OpenTelemetry Java agent in each JVM service, Jaeger beside
// them, and everything made safe to run next to whatever else is on this machine. Pure functions
// only, so they can be tested without Docker.

const AGENT = '/otel/opentelemetry-javaagent.jar'
/** The agent loads its own classes: metaspace caps below this stop the JVM at startup. */
const METASPACE_MB = 256
/** What the agent costs in memory, added to a service's mem_limit. */
const AGENT_MB = 256
export const JAEGER_IMAGE = 'jaegertracing/jaeger:2.23.0'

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

/** The FROM ... line that starts the image's last stage, and everything after it. */
const lastStage = (dockerfile) => {
  const at = [...dockerfile.matchAll(/^\s*FROM\s/gim)].pop()
  return at ? dockerfile.slice(at.index) : dockerfile
}

/** A JVM runs in it: its image or the image its Dockerfile ends on is a Java one. */
export function isJvm(service, dockerfile) {
  const java = /\b(openjdk|temurin|corretto|zulu|liberica|jdk|jre|java|graalvm|semeru|microsoft\/openjdk)\b/i
  if (dockerfile) {
    const stage = lastStage(dockerfile)
    const from = /^\s*FROM\s+(?:--\S+\s+)?(\S+)/im.exec(stage)?.[1] ?? ''
    return java.test(from) || /^\s*(ENTRYPOINT|CMD)\b.*\bjava\b/im.test(stage)
  }
  return java.test(service.image ?? '')
}

/** JAVA_TOOL_OPTIONS as the Dockerfile's last stage sets it, so the image's own caps are kept. */
export function dockerfileJavaOptions(dockerfile) {
  const m = /^\s*ENV\s+JAVA_TOOL_OPTIONS(?:\s*=\s*|\s+)(?:"((?:[^"\\]|\\.)*)"|(.*))$/im.exec(lastStage(dockerfile ?? ''))
  return m ? (m[1] ?? m[2]).trim() : ''
}

/** The ports the Dockerfile's last stage says the program listens on. */
export function exposedPorts(dockerfile) {
  const m = /^\s*EXPOSE\s+(.+)$/im.exec(lastStage(dockerfile ?? ''))
  return m ? m[1].split(/\s+/).map((p) => Number.parseInt(p, 10)).filter(Boolean) : []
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

/**
 * The compose setup to run. `config` is the resolved JSON; `jvm` maps each service to trace to its
 * Dockerfile's text (or null for one that only names an image).
 *
 * - Every published port moves to 127.0.0.1 and to a free port (`port(wanted)` picks it), so
 *   nothing is reachable from the network and nothing clashes with a copy already running.
 * - Volumes and networks are named after this project, never the repo's own.
 * - container_name goes, so the containers are this project's own; restart policies go too.
 * - A service built here gets an image name of its own, so the build never overwrites a tag the
 *   repo pulls (a deploy's registry image, say).
 * - Each JVM service gets the agent, its service name, Jaeger as where spans go, and the method
 *   list, when there is one.
 */
export function traced(config, { project, jvm, agentDir, methods = '', port }) {
  const out = structuredClone(config)
  out.name = project
  // `config` writes each volume's and network's full name (mordi_postgres_data), which would point
  // this project at the repo's own data, and `down -v` would then delete it. Without the name,
  // compose names them after this project. An external one is shared on purpose: not touched.
  for (const kind of ['volumes', 'networks'])
    for (const [key, v] of Object.entries(out[kind] ?? {})) {
      if (v?.external) throw new Error(`the ${kind.slice(0, -1)} ${v.name ?? key} is external, shared with whatever else uses it; recording would write to it`)
      if (v) delete v.name
    }
  const urls = {}
  for (const [name, s] of Object.entries(out.services ?? {})) {
    delete s.container_name
    s.restart = 'no'
    if (s.build) s.image = `${project}-${name}:record`
    s.ports = (s.ports ?? []).map((p) => (p.published ? { ...p, host_ip: '127.0.0.1', published: String(port(Number(p.published))) } : p))
  }
  const net = Object.keys(out.networks ?? {})[0] ?? 'default'
  for (const [name, dockerfile] of Object.entries(jvm)) {
    const s = out.services[name]
    if (!s) throw new Error(`no service called ${name}`)
    const env = (s.environment ??= {})
    Object.assign(env, {
      JAVA_TOOL_OPTIONS: javaOptions(env.JAVA_TOOL_OPTIONS ?? dockerfileJavaOptions(dockerfile)),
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
    // a program no one can reach makes no requests: publish the port it listens on
    if (!s.ports.some((p) => p.published)) {
      const target = exposedPorts(dockerfile)[0] ?? 8080
      s.ports.push({ mode: 'ingress', target, published: String(port(target)), protocol: 'tcp', host_ip: '127.0.0.1' })
    }
    urls[name] = `http://127.0.0.1:${s.ports.find((p) => p.published).published}`
  }
  const jaegerPort = port(16686)
  out.services.jaeger = {
    image: JAEGER_IMAGE,
    restart: 'no',
    ports: [{ mode: 'ingress', target: 16686, published: String(jaegerPort), protocol: 'tcp', host_ip: '127.0.0.1' }],
    ...(out.networks && { networks: { [net]: null } }),
  }
  return { config: out, urls, jaeger: `http://127.0.0.1:${jaegerPort}` }
}
