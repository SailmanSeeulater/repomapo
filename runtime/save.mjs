// Saves the runs a Jaeger already holds as a recording the board replays, for a program you
// started yourself (runtime/mordi/trace.sh, say). `npm run record` does this for you at the end.
//
//   node runtime/save.mjs [service] [--minutes 30] [--out public/data/runtime.json]
//
// Startup noise (traces with no request, job or function in them) is left out. Reads Jaeger 2's
// /api/v3 at http://localhost:16686 (JAEGER).

import { readRuns, save } from './lib/recording.mjs'

const JAEGER = process.env.JAEGER ?? 'http://localhost:16686'
const args = process.argv.slice(2)
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const service = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')) ?? 'mordi-backend'
const minutes = Number(opt('--minutes') ?? 30)
const out = opt('--out') ?? new URL('../public/data/runtime.json', import.meta.url).pathname

const runs = await readRuns(JAEGER, [service], Date.now() - minutes * 60e3)
console.log(`wrote ${out}: ${save(runs, out)}`)
