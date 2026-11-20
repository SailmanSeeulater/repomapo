// Turns a repomapo index into the OpenTelemetry Java agent's list of methods to trace, so the
// layer between a controller and its repositories (services, schedulers, listeners) gets spans
// too. Free instrumentation stops at the framework's edges; the index knows what is in between.
//
//   node runtime/methods.mjs public/data/threads.json > .cache/otel/methods.txt
//
// Prints one line in the format of -Dotel.instrumentation.methods.include:
//   com.acme.FooService[a,b];com.acme.BarJob[run]
//
// Left out: tests, and the kinds of class the agent already covers or that only hold data
// (controllers, repositories, entities, DTOs, configuration, exceptions), and main.

import { readFileSync } from 'node:fs'

const file = process.argv[2]
if (!file) {
  console.error('usage: node runtime/methods.mjs <index.json>')
  process.exit(1)
}
const index = JSON.parse(readFileSync(file, 'utf8'))
const SKIP_DIR = /\/(test|tests)\/|\/(controller|controllers|repository|repositories|model|models|entity|entities|dto|dtos|config|exception|exceptions)\//
const SKIP_CLASS = /(Controller|Repository|Request|Response|Exception|Config|Configuration|Properties)$/

const byClass = new Map()
for (const s of index.symbols) {
  if (s.kind !== 'method') continue
  const path = index.files[s.def.file].path
  if (SKIP_DIR.test('/' + path)) continue
  // "... com/acme/service/FooService#bar()." and nested "...#Outer#Inner#bar()."
  const m = /\s(\S+?)#(.+)#([^#(]+)\(\)\.$/.exec(' ' + s.id) ?? /\s(\S+?)#([^#(]+)\(\)\.$/.exec(' ' + s.id)
  if (!m) continue
  const [owner, method] = m.length === 4 ? [`${m[1]}#${m[2]}`, m[3]] : [m[1], m[2]]
  // a nested class is Outer$Inner to the JVM
  const cls = owner.replace(/\//g, '.').replace(/#/g, '$').replace(/`/g, '')
  if (SKIP_CLASS.test(cls.split(/[.$]/).pop()) || method.startsWith('`') || method === 'lambda') continue
  // A span on main stays open for the whole startup, and every job scheduled while it is open
  // inherits it: a timer's run would show up inside the program's start.
  if (method === 'main') continue
  ;(byClass.get(cls) ?? byClass.set(cls, new Set()).get(cls)).add(method)
}
const out = [...byClass].sort(([a], [b]) => a.localeCompare(b)).map(([cls, ms]) => `${cls}[${[...ms].sort().join(',')}]`)
console.error(`${out.length} classes, ${[...byClass.values()].reduce((n, s) => n + s.size, 0)} methods`)
console.log(out.join(';'))
