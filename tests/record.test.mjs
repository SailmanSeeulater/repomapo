import { describe, expect, it } from 'vitest'
import {
  bytes,
  dockerfileEnv,
  dockerfileJavaOptions,
  dockerPorts,
  envFilePaths,
  envKeys,
  exposedPorts,
  isJvm,
  javaOptions,
  missingVars,
  portAllocator,
  stageChain,
  traced,
  wantedPorts,
  wantsSecret,
  withoutEnvFiles,
} from '../runtime/lib/compose.mjs'
import { noRuns, toOtlp } from '../runtime/lib/recording.mjs'
import { parseOtlp, runsOf } from '../src/data/runtime.ts'

const DOCKERFILE = `FROM eclipse-temurin:21-jdk-alpine AS build
RUN ./mvnw package
FROM eclipse-temurin:21-jre-alpine
EXPOSE 8081
ENV JAVA_TOOL_OPTIONS="-Xmx256m -XX:MaxMetaspaceSize=160m -XX:+UseSerialGC"
ENTRYPOINT ["java", "-jar", "app.jar"]
`

describe('reading a repo', () => {
  it('tells a JVM service by the stage its image ends on', () => {
    expect(isJvm({}, DOCKERFILE)).toBe(true)
    expect(isJvm({}, 'FROM maven:3 AS build\nFROM node:22\nCMD ["node", "x.js"]')).toBe(false)
    expect(isJvm({ image: 'postgres:16' }, null)).toBe(false)
    expect(isJvm({ image: 'eclipse-temurin:21' }, null)).toBe(true)
  })
  it('keeps the options and port of the last stage', () => {
    expect(dockerfileJavaOptions(DOCKERFILE)).toBe('-Xmx256m -XX:MaxMetaspaceSize=160m -XX:+UseSerialGC')
    expect(exposedPorts(DOCKERFILE)).toEqual([8081])
  })
  it('puts the agent first and raises a metaspace cap the agent would not fit in', () => {
    expect(javaOptions('-Xmx256m -XX:MaxMetaspaceSize=160m')).toBe('-javaagent:/otel/opentelemetry-javaagent.jar -Xmx256m -XX:MaxMetaspaceSize=256m')
    expect(javaOptions('-XX:MaxMetaspaceSize=1g')).toContain('MaxMetaspaceSize=1g')
    expect(javaOptions('')).toBe('-javaagent:/otel/opentelemetry-javaagent.jar')
  })
  it('reads the variables compose warned about', () => {
    const err = 'level=warning msg="The \\"DB_PASSWORD\\" variable is not set. Defaulting to a blank string."\nerror: required variable JWT_SECRET is missing a value: set it'
    expect(missingVars(err)).toEqual({ unset: ['DB_PASSWORD'], required: ['JWT_SECRET'] })
  })
  it('makes up passwords and secrets, never other services\' keys', () => {
    expect(['DB_PASSWORD', 'JWT_SECRET', 'REDIS_PASS'].map((v) => wantsSecret(v, false))).toEqual([true, true, true])
    expect(['RESEND_API_KEY', 'GITHUB_TOKEN', 'APP_URL'].map((v) => wantsSecret(v, false))).toEqual([false, false, false])
    expect(wantsSecret('ANYTHING', true)).toBe(true)
  })
  it('follows FROM <alias> back through earlier stages', () => {
    const file = `FROM eclipse-temurin:21-jre AS base
ENV JAVA_TOOL_OPTIONS=-Xmx1g LANG=C
EXPOSE 9000
FROM base AS app
ENV LANG=en_US.UTF-8
COPY app.jar .
`
    const chain = stageChain(file)
    expect(chain.map((s) => s.alias)).toEqual(['base', 'app'])
    expect(isJvm({}, chain)).toBe(true)
    expect(dockerfileEnv(chain)).toEqual({ JAVA_TOOL_OPTIONS: '-Xmx1g', LANG: 'en_US.UTF-8' })
    expect(exposedPorts(chain)).toEqual([9000])
    // a later stage's EXPOSE comes first
    expect(exposedPorts(`${file}EXPOSE 8081\n`)).toEqual([8081, 9000])
  })
  it('fills ARGs declared before the first FROM into FROM lines', () => {
    for (const from of ['${JDK}', '$JDK', '${JDK:-node:22}']) expect(isJvm({}, `ARG JDK=eclipse-temurin:21\nFROM ${from}\n`)).toBe(true)
    expect(stageChain('ARG BASE\nFROM ${BASE:-amazoncorretto:21}\n')[0].from).toBe('amazoncorretto:21')
    expect(isJvm({}, 'ARG IMG=node:22\nFROM $IMG\n')).toBe(false)
  })
  it('stops at build.target, else at the last stage', () => {
    const file = 'FROM maven:3 AS build\nFROM eclipse-temurin:21 AS jvm\nEXPOSE 8080\nFROM node:22 AS web\nEXPOSE 3000\n'
    expect(isJvm({}, stageChain(file, 'jvm'))).toBe(true)
    expect(exposedPorts(stageChain(file, 'jvm'))).toEqual([8080])
    expect(isJvm({}, stageChain(file))).toBe(false)
    expect(stageChain(file, 'nope').at(-1).alias).toBe('web')
  })
  it('reads ENV with several pairs, quotes and escapes, and the legacy form', () => {
    const chain = stageChain(`FROM eclipse-temurin:21
ENV JAVA_TOOL_OPTIONS="-Xmx256m -Dname=a\\"b" OTHER=1 SPACED=two\\ words
`)
    expect(dockerfileEnv(chain)).toEqual({ JAVA_TOOL_OPTIONS: '-Xmx256m -Dname=a"b', OTHER: '1', SPACED: 'two words' })
    expect(dockerfileJavaOptions('FROM eclipse-temurin:21\nENV JAVA_TOOL_OPTIONS -Xmx256m -XX:+UseSerialGC\n')).toBe('-Xmx256m -XX:+UseSerialGC')
    expect(dockerfileJavaOptions('FROM eclipse-temurin:21\nENV JAVA_TOOL_OPTIONS "-Xmx256m -Dx=1"\n')).toBe('-Xmx256m -Dx=1')
  })
  it('joins lines continued with a backslash', () => {
    const file = 'FROM eclipse-temurin:21\nENV JAVA_TOOL_OPTIONS="-Xmx256m \\\n    -XX:+UseSerialGC" \\\n    LANG=C\nEXPOSE \\\n  8443\n'
    expect(dockerfileEnv(file)).toEqual({ JAVA_TOOL_OPTIONS: '-Xmx256m     -XX:+UseSerialGC', LANG: 'C' })
    expect(exposedPorts(file)).toEqual([8443])
  })
  it('finds the env files a compose file names, in each form compose allows', () => {
    const raw = `services:
  api:
    env_file: .env # the real one
  worker:
    env_file:
      - ./worker.env
      - "shared.env"
  web:
    env_file:
    - path: ./web.env
      required: false
    - path: ./override.env
  jobs:
    env_file: [jobs.env, {path: extra.env, required: false}]
    environment:
      A: b
`
    expect(envFilePaths(raw)).toEqual(['.env', './worker.env', 'shared.env', './web.env', './override.env', 'jobs.env', 'extra.env'])
    expect(envFilePaths('services:\n  db:\n    image: postgres\n')).toEqual([])
  })
  it('reads the names an env file sets, never a value spread over lines', () => {
    expect(envKeys('# real keys\nRESEND_API_KEY=re_123\nexport DB_PASSWORD="x"\n\nCERT="-----BEGIN\nNOT_A_KEY=1\n-----END"\nEMPTY=\nBARE\n')).toEqual(['RESEND_API_KEY', 'DB_PASSWORD', 'CERT', 'EMPTY', 'BARE'])
  })
  it('takes out what env files set, unless the compose file names it, and makes up secrets', () => {
    const config = { services: { api: { environment: { RESEND_API_KEY: 're_real', DB_PASSWORD: 'real', APP_URL: 'http://x', OWN: '1' } }, db: { image: 'postgres' } } }
    const raw = 'services:\n  api:\n    env_file: .env\n    environment:\n      APP_URL: http://x\n'
    const r = withoutEnvFiles(config, ['RESEND_API_KEY', 'DB_PASSWORD', 'APP_URL'], raw, (k) => `made-up-${k}`)
    expect(r.config.services.api.environment).toEqual({ DB_PASSWORD: 'made-up-DB_PASSWORD', APP_URL: 'http://x', OWN: '1' })
    expect(r.left).toEqual(['RESEND_API_KEY'])
    expect(r.filled).toEqual(['DB_PASSWORD'])
    expect(config.services.api.environment.RESEND_API_KEY).toBe('re_real')
  })
  it('reads memory sizes', () => {
    expect([bytes('512m'), bytes('1g'), bytes(1024), bytes('536870912')]).toEqual([512 * 1024 ** 2, 1024 ** 3, 1024, 536870912])
  })
})

describe('traced', () => {
  const config = {
    name: 'shop',
    services: {
      api: {
        build: { context: '/repo/api', dockerfile: 'Dockerfile' },
        image: 'ghcr.io/acme/api:latest',
        container_name: 'shop-api',
        restart: 'unless-stopped',
        environment: { DB_URL: 'jdbc:postgresql://db/shop' },
        mem_limit: '536870912',
        depends_on: { db: { condition: 'service_started', required: true } },
        networks: { default: null },
      },
      db: {
        image: 'postgres:16',
        ports: [{ mode: 'ingress', target: 5432, published: '5432', protocol: 'tcp' }],
        volumes: [{ type: 'volume', source: 'data', target: '/var/lib/postgresql/data' }],
        networks: { default: null },
      },
    },
    volumes: { data: { name: 'shop_data' } },
    networks: { default: { name: 'shop_default', ipam: {} } },
  }
  const ports = new Map([[5432, 5433], [8081, 8081], [16686, 16687]])
  const plan = traced(config, { project: 'repomapo-shop', jvm: { api: DOCKERFILE }, agentDir: '/agent', methods: 'a.B[c]', port: (p) => ports.get(p), repoDir: '/repo' })
  const { api, db, jaeger } = plan.config.services

  it('makes the project its own: name, volumes, networks, containers, image tags', () => {
    expect(plan.config.name).toBe('repomapo-shop')
    expect(plan.config.volumes).toEqual({ data: {} })
    expect(plan.config.networks.default.name).toBeUndefined()
    expect(api.container_name).toBeUndefined()
    expect(api.image).toBe('repomapo-shop-api:record')
    expect(db.image).toBe('postgres:16')
    expect([api.restart, db.restart]).toEqual(['no', 'no'])
  })
  it('publishes ports on loopback only, moved where taken', () => {
    expect(db.ports[0]).toMatchObject({ host_ip: '127.0.0.1', published: '5433' })
    expect(api.ports[0]).toMatchObject({ host_ip: '127.0.0.1', published: '8081', target: 8081 })
    expect(plan.urls).toEqual({ api: 'http://127.0.0.1:8081' })
    expect(plan.jaeger).toBe('http://127.0.0.1:16687')
  })
  it('adds the agent to the JVM service, keeping its own options', () => {
    expect(api.environment).toMatchObject({
      DB_URL: 'jdbc:postgresql://db/shop',
      JAVA_TOOL_OPTIONS: '-javaagent:/otel/opentelemetry-javaagent.jar -Xmx256m -XX:MaxMetaspaceSize=256m -XX:+UseSerialGC',
      OTEL_SERVICE_NAME: 'api',
      OTEL_INSTRUMENTATION_METHODS_INCLUDE: 'a.B[c]',
    })
    expect(api.volumes).toEqual([{ type: 'bind', source: '/agent', target: '/otel', read_only: true }])
    expect(api.mem_limit).toBe(String(768 * 1024 ** 2))
    expect(Object.keys(api.depends_on)).toEqual(['db', 'jaeger'])
    expect(jaeger.networks).toEqual({ default: null })
  })
  it('leaves the input alone', () => {
    expect(config.services.api.container_name).toBe('shop-api')
    expect(config.volumes.data.name).toBe('shop_data')
  })
  const run = (cfg, more = {}) => traced(cfg, { project: 'p', jvm: {}, agentDir: '/agent', port: (p) => p, repoDir: '/repo', ...more })
  const one = (service, more) => run({ services: { x: service, other: { image: 'redis' } } }, more)
  it('will not run on an external volume', () => {
    expect(() => run({ ...config, volumes: { data: { external: true, name: 'prod' } } })).toThrow(/external/)
  })
  it('publishes every port on loopback, those without a published port and ranges too', () => {
    const { config: c } = one({
      image: 'minio',
      ports: [
        { mode: 'ingress', target: 9000, protocol: 'tcp' },
        { mode: 'ingress', target: 80, published: '8000-8010', protocol: 'tcp', host_ip: '0.0.0.0' },
      ],
    })
    expect(c.services.x.ports).toEqual([
      { mode: 'ingress', target: 9000, protocol: 'tcp', host_ip: '127.0.0.1', published: '9000' },
      { mode: 'ingress', target: 80, published: '8000', protocol: 'tcp', host_ip: '127.0.0.1' },
    ])
  })
  it('reaches a JVM service through its first port, or publishes EXPOSE when it has none', () => {
    const svc = { build: { context: '/repo' }, ports: [{ target: 8443 }, { target: 9090, published: '9091' }] }
    expect(one(svc, { jvm: { x: DOCKERFILE } }).urls).toEqual({ x: 'http://127.0.0.1:8443' })
    expect(one({ build: { context: '/repo' } }, { jvm: { x: DOCKERFILE } }).urls).toEqual({ x: 'http://127.0.0.1:8081' })
    expect(one({ build: { context: '/repo' } }, { jvm: { x: 'FROM eclipse-temurin:21\n' } }).urls).toEqual({ x: 'http://127.0.0.1:8080' })
  })
  it('refuses whatever reaches the machine outside the containers', () => {
    const refused = [
      [{ privileged: true }, /x sets privileged/],
      [{ network_mode: 'host' }, /x sets network_mode/],
      [{ network_mode: 'container:someone-else' }, /x sets network_mode/],
      [{ pid: 'host' }, /x sets pid/],
      [{ ipc: 'host' }, /x sets ipc/],
      [{ userns_mode: 'host' }, /x sets userns_mode/],
      [{ cap_add: ['SYS_ADMIN'] }, /x sets cap_add/],
      [{ devices: [{ source: '/dev/sda', target: '/dev/sda', permissions: 'rwm' }] }, /x sets devices/],
      [{ security_opt: ['seccomp:unconfined'] }, /x sets security_opt/],
      [{ volumes: [{ type: 'bind', source: '/var/run/docker.sock', target: '/var/run/docker.sock' }] }, /x sets volumes/],
      [{ volumes: [{ type: 'bind', source: '/repo/../etc', target: '/etc2' }] }, /x sets volumes/],
      // the recorder's own agent folder is outside the repo too, and the repo may not mount it
      [{ volumes: [{ type: 'bind', source: '/agent', target: '/w' }] }, /x sets volumes/],
      [{ volumes_from: ['container:someone-else:ro'] }, /x sets volumes_from/],
      [{ build: { context: '/home/me' } }, /x sets build.context/],
      [{ build: { context: '/repo', ssh: ['default'] } }, /x sets build.ssh/],
    ]
    for (const [service, error] of refused) expect(() => one({ image: 'busybox', ...service }), JSON.stringify(service)).toThrow(error)
    expect(() => run({ services: {}, secrets: { key: { file: '/home/me/.ssh/id_rsa' } } })).toThrow(/secret key reads/)
    expect(() => run({ services: {}, configs: { c: { file: '/etc/passwd' } } })).toThrow(/config c reads/)
    // a symlink in the repo that leads out of it
    const realpath = (p) => p.replace('/repo/link', '/etc')
    expect(() => one({ volumes: [{ type: 'bind', source: '/repo/link', target: '/x' }] }, { realpath })).toThrow(/outside the repo/)
  })
  it('lets namespaces be shared within the project', () => {
    const { config: c } = run({
      services: {
        app: { image: 'busybox', container_name: 'shop-app' },
        a: { image: 'busybox', network_mode: 'service:app', ipc: 'shareable' },
        b: { image: 'busybox', network_mode: 'container:shop-app', pid: 'service:app' },
        d: { image: 'busybox', ipc: 'private', volumes_from: ['container:shop-app:ro', 'container:shop-app', 'app:rw'] },
      },
      secrets: { key: { file: '/repo/secrets/key.txt' } },
    })
    expect(c.services.b.network_mode).toBe('service:app')
    // the access mode survives, so a read-only mount stays read-only
    expect(c.services.d.volumes_from).toEqual(['app:ro', 'app', 'app:rw'])
    expect(c.services.a.ipc).toBe('shareable')
  })
  it('mounts the repo read-only, and keeps the agent', () => {
    const { config: c } = one(
      { build: { context: '/repo' }, volumes: [{ type: 'bind', source: '/repo/data', target: '/data', bind: { create_host_path: true } }, { type: 'volume', source: 'v', target: '/v' }] },
      { jvm: { x: DOCKERFILE } },
    )
    expect(c.services.x.volumes).toEqual([
      { type: 'bind', source: '/repo/data', target: '/data', bind: { create_host_path: true }, read_only: true },
      { type: 'volume', source: 'v', target: '/v' },
      { type: 'bind', source: '/agent', target: '/otel', read_only: true },
    ])
  })
  it('puts Jaeger on every network a traced service is on', () => {
    const { config: c } = run(
      {
        services: {
          api: { build: { context: '/repo' }, networks: { back: null, front: null } },
          worker: { build: { context: '/repo' } },
          sidecar: { build: { context: '/repo' }, network_mode: 'service:proxy' },
          proxy: { image: 'nginx', networks: { edge: null } },
        },
        networks: { back: {}, front: {}, edge: {} },
      },
      { jvm: { api: DOCKERFILE, worker: DOCKERFILE, sidecar: DOCKERFILE } },
    )
    expect(c.services.jaeger.networks).toEqual({ back: null, default: null, edge: null, front: null })
    expect(c.networks.default).toEqual({})
    // the sidecar is reached through the service whose network it shares
    expect(c.services.sidecar.ports).toEqual([])
    expect(c.services.proxy.ports).toEqual([{ mode: 'ingress', target: 8081, published: '8081', protocol: 'tcp', host_ip: '127.0.0.1' }])
  })
  it('hands out each host port once', () => {
    const cfg = {
      services: {
        a: { image: 'x', ports: [{ target: 8080, published: '8080' }] },
        b: { image: 'y', ports: [{ target: 8080, published: '8080' }] },
        tools: { image: 'jaeger', ports: [{ target: 16686, published: '16686' }] },
      },
    }
    expect(wantedPorts(cfg, {})).toEqual([8080, 8080, 16686, 16686])
    const port = portAllocator(new Set([8080, 16686]), [20000, 20001, 20002, 20003])
    const plan = run(cfg, { port })
    const published = [plan.config.services.a, plan.config.services.b, plan.config.services.tools].map((s) => s.ports[0].published)
    expect(published).toEqual(['8080', '20000', '16686'])
    expect(plan.jaeger).toBe('http://127.0.0.1:20001')
    expect(() => portAllocator(new Set(), [])(80)).toThrow(/free ports/)
  })
  it('reads the host ports running containers publish', () => {
    expect([...dockerPorts('0.0.0.0:5432->5432/tcp, [::]:5432->5432/tcp\n6379/tcp\n127.0.0.1:8000-8002->8000-8002/tcp\n:::9000->9000/tcp')]).toEqual([5432, 8000, 8001, 8002, 9000])
  })
})

describe('saving', () => {
  it('will not write an empty recording', () => {
    expect(noRuns([], ['api'], 'http://127.0.0.1:16686')).toMatch(/no traces from api at http:\/\/127.0.0.1:16686.*agent did not load/)
    expect(noRuns([{ spans: [] }], ['api'], 'x')).toBeNull()
  })
})

describe('toOtlp', () => {
  it('writes runs back as OTLP that reads the same', () => {
    const str = (key, v) => ({ key, value: { stringValue: v } })
    const doc = {
      resourceSpans: [
        {
          resource: { attributes: [str('service.name', 'api'), str('host.name', 'my-laptop')] },
          scopeSpans: [
            {
              scope: { name: 'io.opentelemetry.tomcat' },
              spans: [{ traceId: 't', spanId: 'a', name: 'GET /x', kind: 2, startTimeUnixNano: '1000000000', endTimeUnixNano: '1005000000', attributes: [str('http.route', '/x'), { key: 'http.response.status_code', value: { intValue: '200' } }] }],
            },
          ],
        },
      ],
    }
    const runs = runsOf(parseOtlp(doc))
    const again = toOtlp(runs)
    expect(runsOf(parseOtlp(again))).toEqual(runs)
    // the machine it ran on stays out
    expect(JSON.stringify(again)).not.toContain('my-laptop')
  })
})
