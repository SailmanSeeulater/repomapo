// The routes Start here finds in an index, read with the app's own code (src/data/flows.ts) so the
// recorder and the board agree on what a route is. The app's TypeScript imports leave off ".ts",
// which a bundler fills in and Node does not: a resolve hook does it here.

import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'

registerHooks({
  resolve(spec, ctx, next) {
    if (spec.startsWith('.') && !/\.\w+$/.test(spec) && ctx.parentURL?.endsWith('.ts')) {
      const url = new URL(spec + '.ts', ctx.parentURL)
      if (existsSync(fileURLToPath(url))) return next(url.href, ctx)
    }
    return next(spec, ctx)
  },
})

const { buildIndex } = await import('../../src/data/index.ts')
const { entryPoints } = await import('../../src/data/flows.ts')

/** "GET /api/goals", ... for each HTTP route the index has, once each. */
export function routes(raw) {
  const index = buildIndex(raw, 'index')
  return [...new Set(entryPoints(index).filter((e) => e.kind === 'http').map((e) => e.label))]
}
