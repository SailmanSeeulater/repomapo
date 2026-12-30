import { describe, expect, it } from 'vitest'
import type { Folder } from '../src/data/model'
import { N, within } from '../src/views/map/geometry'
import { Sky } from '../src/views/map/sky'

const folder = (path: string, n: number) => ({ path, name: path, parts: Array.from({ length: n }), to: new Map() }) as unknown as Folder
const repo = Object.entries({ service: 134, repository: 70, feeds: 67, push: 61, exception: 54, controller: 51, together: 33, config: 18, model: 18, mail: 17, dto: 2, backend: 1 }).map(([p, n]) => folder(p, n))
const wide = { x: 20, y: 124, w: 1240, h: 656 }
const lands = { wide, narrow: { x: 20, y: 158, w: 660, h: 588 }, phone: { x: 20, y: 178, w: 335, h: 434 } }

describe('the sky', () => {
  for (const [name, land] of Object.entries(lands))
    it(`keeps everything apart and in sight for three minutes (${name})`, () => {
      const sky = new Sky(repo, land)
      let moved = 0, fastest = 0
      for (let s = 0; s < 180; s += 2) {
        sky.step(2)
        for (const b of sky.bodies) {
          const { ring } = b.region
          const speed = Math.hypot(b.vx, b.vy)
          moved += speed
          fastest = Math.max(fastest, speed)
          for (let k = 0; k < N; k++) {
            const x = ring[k * 2], y = ring[k * 2 + 1]
            expect(x >= land.x && x <= land.x + land.w && y >= land.y && y <= land.y + land.h).toBe(true)
            for (const o of sky.bodies) if (o !== b && within(o.region.ring, x, y)) throw new Error(`${b.path} is inside ${o.path} at ${s}s`)
          }
        }
      }
      const usual = moved / (90 * sky.bodies.length)
      // still going at the end, and never in a hurry
      expect(usual).toBeGreaterThan(2)
      expect(usual).toBeLessThan(25)
      expect(fastest).toBeLessThan(80)
    })

  it('gives the largest the most gravity, and only the next two a say', () => {
    const sky = new Sky(repo, wide)
    expect(sky.bodies.slice(0, 3).map((b) => b.path)).toEqual(['service', 'repository', 'feeds'])
    const totals = [0, 0, 0, 0]
    for (let s = 0; s < 240; s++) {
      sky.step(1)
      totals.forEach((_, n) => (totals[n] += sky.gravity(n)))
      expect(sky.gravity(0)).toBeGreaterThanOrEqual(Math.max(sky.gravity(1), sky.gravity(2)))
    }
    expect(totals[0]).toBeGreaterThan(totals[1])
    expect(totals[1]).toBeGreaterThan(0)
    expect(totals[2]).toBeGreaterThan(0)
    expect(totals[3]).toBe(0)
  })

  it('lets the second largest win what comes close to it', () => {
    const sky = new Sky(repo, wide)
    const [first, second] = sky.bodies
    const nx = (second.x - first.x) / Math.hypot(second.x - first.x, second.y - first.y), ny = (second.y - first.y) / Math.hypot(second.x - first.x, second.y - first.y)
    const towards = (x: number, y: number) => {
      const p = sky.pull({ x, y })
      return p.x * nx + p.y * ny
    }
    expect(towards(first.x + nx * first.r, first.y + ny * first.r)).toBeLessThan(0)
    expect(towards(second.x - nx * second.r * 0.6, second.y - ny * second.r * 0.6)).toBeGreaterThan(0)
  })

  it('keeps its places when the window changes, and copes with very few folders', () => {
    const sky = new Sky(repo, wide)
    sky.step(30)
    const next = new Sky(repo, { ...wide, w: 1000 }, sky)
    for (const b of next.bodies) {
      const was = sky.bodies.find((o) => o.path === b.path)!
      expect(Math.abs((b.x - 20) / 1000 - (was.x - 20) / 1240)).toBeLessThan(0.08)
    }
    for (const few of [repo.slice(0, 1), repo.slice(0, 2)]) {
      const s = new Sky(few, wide)
      s.step(60)
      expect(s.bodies.every((b) => Number.isFinite(b.x + b.y + b.region.ring[0]))).toBe(true)
    }
  })
})
