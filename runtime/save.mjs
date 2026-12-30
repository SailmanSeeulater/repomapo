// Saves the runs a Jaeger already holds as a recording the board replays, for a program you
// started yourself (runtime/mordi/trace.sh, say). `npm run record` does this for you at the end.
//
//   node runtime/save.mjs [service] [--minutes 30] [--out public/data/runtime.json] [--force]
//
// Startup noise (traces with no request, job or function in them) is left out. Reads Jaeger 2's
// /api/v3 at http://localhost:16686 (JAEGER). When Jaeger holds no runs it writes nothing and
// exits with an error, so a good recording is never replaced by an empty one; --force writes it.

import { noRuns, readRuns, save } from './lib/recording.mjs'

const JAEGER = process.env.JAEGER ?? 'http://localhost:16686'
const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  console.log('usage: node runtime/save.mjs [service] [--minutes 30] [--out public/data/runtime.json] [--force]')
  process.exit(0)
}
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const VALUED = ['--minutes', '--out']
const service = args.find((a, i) => !a.startsWith('--') && !VALUED.includes(args[i - 1])) ?? 'mordi-backend'
const minutes = Number(opt('--minutes') ?? 30)
const out = opt('--out') ?? new URL('../public/data/runtime.json', import.meta.url).pathname

const runs = await readRuns(JAEGER, [service], Date.now() - minutes * 60e3)
const empty = noRuns(runs, [service], JAEGER)
if (empty && !args.includes('--force')) {
  console.error(empty)
  process.exit(1)
}
console.log(`wrote ${out}: ${save(runs, out)}`)
