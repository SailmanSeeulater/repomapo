import { baseName, dirName } from './index'

/** More areas than this on one map and none can be read. */
export const MOST = 20
const PLAIN = new Set(['src', 'main', 'java', 'kotlin', 'commonMain', 'jvmMain', 'androidMain', 'app', 'lib', '.', ''])

/**
 * Which area of the map each folder belongs to: its own, unless there are too many. Then the ones
 * with the fewest files go into the folder above them, until what is left fits.
 */
export function areasOf(paths: string[], most = MOST): Map<string, string> {
  // the top folder has no name of its own
  const size = new Map<string, number>()
  for (const p of paths) size.set(dirName(p), (size.get(dirName(p)) ?? 0) + 1)
  const area = new Map([...size.keys()].map((d) => [d, d]))
  const depth = (d: string) => (d ? d.split('/').length : 0)
  while (size.size > most) {
    let least = '', best = Infinity
    for (const [d, n] of size) {
      if (!d) continue
      // of two as small, the deeper one: it is the more particular
      const cost = n - depth(d) / 1000
      if (cost < best) [least, best] = [d, cost]
    }
    if (best === Infinity) break
    // up to the nearest folder that is an area already, or else one that would take in at least one more
    let up = dirName(least)
    while (up && !size.has(up) && ![...size.keys()].some((d) => d !== least && d.startsWith(up + '/'))) up = dirName(up)
    size.set(up, (size.get(up) ?? 0) + size.get(least)!)
    size.delete(least)
    for (const [d, a] of area) if (a === least) area.set(d, up)
  }
  for (const [d, a] of area) if (!a) area.set(d, '.')
  return area
}

/**
 * Which area a file is in. A repo that keeps nearly all of its files in one folder gets an area for
 * each of those files: a map with one place on it says nothing.
 */
export function areaFinder(paths: string[], most = MOST): { of(path: string): string; all: Set<string> } {
  const area = areasOf(paths, most), files = new Set<string>()
  const by = new Map<string, string[]>()
  for (const p of paths) (by.get(dirName(p)) ?? by.set(dirName(p), []).get(dirName(p))!).push(p)
  const areas = new Set(area.values()).size
  if (areas < 6) for (const list of by.values()) if (list.length > 3 && list.length > paths.length / 2 && areas - 1 + list.length <= most + 4) for (const p of list) files.add(p)
  const of = (path: string) => (files.has(path) ? path : (area.get(dirName(path)) ?? dirName(path)))
  return { of, all: new Set(paths.map(of)) }
}

const CODE = /\.(kt|java|py|[mc]?[jt]sx?)$/
/** The path without what every build tool puts in it: src/main/java, src/commonMain/kotlin. */
const telling = (d: string) => bare(d).split('/').filter((x, i, all) => !PLAIN.has(x) && all[i - 1] !== 'src' && !/^[[(]/.test(x))
/** A file goes by its name; one that stands for its folder, by the folder's. */
const bare = (d: string) => (CODE.test(d) ? d.replace(/\/(__init__|index)\.\w+$/, '').replace(CODE, '') : d)

/** What to call each area: the last part of its path, with more of it where two would be called the same. */
export function namesOf(areas: Iterable<string>): Map<string, string> {
  const all = [...new Set(areas)], out = new Map<string, string>()
  const own = (d: string) => telling(d).at(-1)?.replace(/^_+(?=\w)/, '') ?? (d !== '.' ? baseName(bare(d)).replace(/^\((.+)\)$/, '$1') : all.length > 1 ? 'everything else' : 'root')
  const module = (d: string) => (d.includes('/src/') ? baseName(d.slice(0, d.indexOf('/src/'))) : '')
  const by = new Map<string, string[]>()
  for (const d of all) (by.get(own(d)) ?? by.set(own(d), []).get(own(d))!).push(d)
  const taken = new Set([...by].filter(([, same]) => same.length === 1).map(([name]) => name))
  for (const [name, same] of by)
    for (const d of same) {
      if (same.length === 1) {
        out.set(d, name)
        continue
      }
      // the last part of its path that the others do not have; of the source folders only if nothing else tells them apart
      const theirs = new Set(same.filter((o) => o !== d).flatMap((o) => o.split('/')))
      const own = (parts: string[]) => parts.filter((x) => !theirs.has(x) && x !== name).at(-1)
      const mine = own(telling(d)) ?? own(d.split('/').filter((x) => !/^[[(]/.test(x)))
      const alone = !!mine && mine === module(d) && all.filter((o) => module(o) === mine).length === 1
      const called = alone ? mine : mine ? `${mine} ${name}` : name
      let free = called
      for (let i = 2; taken.has(free); i++) free = `${called} ${i}`
      taken.add(free)
      out.set(d, free)
    }
  return out
}
