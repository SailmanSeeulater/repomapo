import { describe, expect, it } from 'vitest'
import { bytes, dockerfileJavaOptions, exposedPorts, isJvm, javaOptions, missingVars, traced, wantsSecret } from '../runtime/lib/compose.mjs'
import { toOtlp } from '../runtime/lib/recording.mjs'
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
  const plan = traced(config, { project: 'repomapo-shop', jvm: { api: DOCKERFILE }, agentDir: '/agent', methods: 'a.B[c]', port: (p) => ports.get(p) })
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
  it('will not run on an external volume', () => {
    expect(() => traced({ ...config, volumes: { data: { external: true, name: 'prod' } } }, { project: 'p', jvm: {}, agentDir: '/a', port: (p) => p })).toThrow(/external/)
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
