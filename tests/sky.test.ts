import { describe, expect, it } from 'vitest'
import { N, within, type Box } from '../src/views/map/geometry'
import { arrange, placesOn, type Tie } from '../src/views/map/places'
import { handed, hand, Sky } from '../src/views/map/sky'

const folder = (path: string, n: number) => ({ path, size: n })
const repo = Object.entries({ service: 134, repository: 70, feeds: 67, push: 61, exception: 54, controller: 51, together: 33, config: 18, model: 18, mail: 17, dto: 2, backend: 1 }).map(([p, n]) => folder(p, n))
const wide = { x: 20, y: 124, w: 1240, h: 656 }
/** Nothing outside the box around an outline can be inside the outline, and this is far quicker to tell. */
const inBox = (b: Box, x: number, y: number) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h
const tie = (a: string, b: string, calls: number): Tie => ({ a, b, calls })
const ties = [tie('controller', 'service', 120), tie('service', 'repository', 180), tie('service', 'push', 30), tie('service', 'mail', 12), tie('feeds', 'together', 60), tie('together', 'repository', 5), tie('config', 'mail', 9), tie('dto', 'model', 4)]
const lands = { wide, narrow: { x: 20, y: 158, w: 660, h: 588 }, phone: { x: 20, y: 178, w: 335, h: 434 } }

describe('the sky', () => {
  for (const [name, land] of Object.entries(lands)) for (const settled of [false, true])
    it(`keeps everything apart and in sight for three minutes (${name}, ${settled ? 'with places' : 'without'})`, () => {
      const sky = new Sky(repo, land, undefined, settled ? placesOn(arrange(repo, ties), land) : undefined)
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
            if (!(x >= land.x && x <= land.x + land.w && y >= land.y && y <= land.y + land.h)) throw new Error(`${b.path} is out of sight at ${s}s`)
            for (const o of sky.bodies) if (o !== b && inBox(o.region.box, x, y) && within(o.region.ring, x, y)) throw new Error(`${b.path} is inside ${o.path} at ${s}s`)
          }
        }
      }
      const usual = moved / (90 * sky.bodies.length)
      // still going at the end, and never in a hurry
      expect(usual).toBeGreaterThan(settled ? 1 : 2)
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

  it('lets every folder float, but always around its own place', () => {
    for (const land of Object.values(lands)) {
      const places = placesOn(arrange(repo, ties), land), sky = new Sky(repo, land, undefined, places)
      const side = Math.min(land.w, land.h)
      const off: number[] = []
      for (let s = 0; s < 300; s += 3) {
        sky.step(3)
        for (const b of sky.bodies) off.push(Math.hypot(b.x - places.get(b.path)!.x, b.y - places.get(b.path)!.y))
      }
      off.sort((a, b) => a - b)
      expect(off[off.length >> 1]).toBeGreaterThan(side * 0.01)
      expect(off[off.length >> 1]).toBeLessThan(side * 0.07)
      expect(off.at(-1)).toBeLessThan(side * 0.2)
    }
  })

  it('falls together around the largest when the floating stops, always the same way, and floats off again', () => {
    for (const land of Object.values(lands)) for (const adrift of [20, 47, 90]) {
      const places = placesOn(arrange(repo, ties), land), sky = new Sky(repo, land, undefined, places)
      const calm = new Sky(repo, land, undefined, places, { resting: true })
      while (!calm.settled) calm.step(1 / 60, false)
      sky.step(adrift)
      expect(sky.settled).toBe(false)
      const spread = () => sky.bodies.slice(1).reduce((sum, b) => sum + Math.hypot(b.x - sky.bodies[0].x, b.y - sky.bodies[0].y) - b.r - sky.bodies[0].r, 0)
      const before = spread()
      let took = 0, fastest = 0
      while (!sky.settled && took < 20) {
        sky.step(1 / 60, false)
        took += 1 / 60
        fastest = Math.max(fastest, ...sky.bodies.map((b) => Math.hypot(b.vx, b.vy)))
      }
      // slowly, and then for good
      expect(took).toBeGreaterThan(4)
      expect(took).toBeLessThan(9)
      expect(fastest).toBeLessThan(140)
      expect(spread()).toBeLessThan(before)
      const [first] = sky.bodies
      expect(Math.hypot(first.x - land.x - land.w / 2, first.y - land.y - land.h / 2)).toBeLessThan(12)
      sky.bodies.forEach((b, i) => {
        expect(Math.hypot(b.x - calm.bodies[i].x, b.y - calm.bodies[i].y)).toBeLessThan(1.5)
        // nobody is left out on its own
        if (i) expect(Math.min(...sky.bodies.filter((o) => o !== b).map((o) => Math.hypot(o.x - b.x, o.y - b.y) - o.r - b.r)), b.path).toBeLessThan(16)
        for (const o of sky.bodies) if (o !== b) expect(Math.hypot(o.x - b.x, o.y - b.y)).toBeGreaterThan((o.r + b.r) * 0.86)
      })
      // on another window it is at rest there too
      const next = new Sky(repo, { ...land, w: land.w * 0.9 }, sky, placesOn(arrange(repo, ties), { ...land, w: land.w * 0.9 }))
      expect(next.bodies.every((b) => Math.hypot(b.x - next.belongs(b)!.x, b.y - next.belongs(b)!.y) < 14)).toBe(true)
      sky.step(25)
      expect(sky.settled).toBe(false)
      expect(sky.fallen).toBe(0)
      for (const b of sky.bodies) expect(Math.hypot(b.x - b.home!.x, b.y - b.home!.y)).toBeLessThan(Math.min(land.w, land.h) * 0.2)
    }
  })

  it('goes with the window without losing its place', () => {
    const plan = arrange(repo, ties), sky = new Sky(repo, wide, undefined, placesOn(plan, wide))
    sky.step(20)
    const places = placesOn(plan, lands.phone), next = new Sky(repo, lands.phone, sky, places)
    for (const b of next.bodies) expect(Math.hypot(b.x - places.get(b.path)!.x, b.y - places.get(b.path)!.y)).toBeLessThan(90)
  })

  it('is handed over once, and only to the repo it was made for', () => {
    const sky = new Sky(repo, wide)
    hand('a', sky)
    expect(handed('b')).toBeNull()
    hand('a', sky)
    expect(handed('a')).toBe(sky)
    expect(handed('a')).toBeNull()
  })
})

describe('where folders belong', () => {
  const plan = arrange(repo, ties)
  const far = (at: Map<string, { x: number; y: number }>, a: string, b: string) => Math.hypot(at.get(a)!.x - at.get(b)!.x, at.get(a)!.y - at.get(b)!.y)

  it('is the same every time, whatever order they come in', () => {
    const again = arrange([...repo].reverse(), [...ties].reverse())
    expect(placesOn(again, wide)).toEqual(placesOn(plan, wide))
  })

  it('puts what calls each other side by side, and the largest in the middle', () => {
    for (const land of Object.values(lands)) {
      const at = placesOn(plan, land)
      const { r } = Object.fromEntries(new Sky(repo, land, undefined, at).bodies.map((b) => [b.path, b])).service
      expect(Math.hypot(at.get('service')!.x - land.x - land.w / 2, at.get('service')!.y - land.y - land.h / 2)).toBeLessThan(r)
      const all = repo.filter((f) => f.path !== 'feeds').map((f) => far(at, 'feeds', f.path)).sort((a, b) => a - b)
      expect(all.indexOf(far(at, 'feeds', 'together'))).toBeLessThan(4)
      expect(far(at, 'config', 'mail')).toBeLessThan(far(at, 'config', 'feeds'))
    }
  })

  it('copes with no calls, few folders and calls to folders that are not there', () => {
    for (const n of [0, 1, 2, 3]) {
      const at = placesOn(arrange(repo.slice(0, n), [...ties, tie('service', 'service', 3), tie('service', 'gone', 3)]), wide)
      expect(at.size).toBe(n)
      expect([...at.values()].every((p) => Number.isFinite(p.x + p.y))).toBe(true)
    }
    expect([...placesOn(arrange(repo, []), wide).values()].every((p) => Number.isFinite(p.x + p.y))).toBe(true)
  })
})
