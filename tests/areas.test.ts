import { describe, expect, it } from 'vitest'
import { areaFinder, areasOf, MOST, namesOf } from '../src/data/areas'

const many = (dir: string, n: number) => Array.from({ length: n }, (_, i) => `${dir}/F${i}.java`)

describe('the areas of a map', () => {
  it('is one per folder while they fit', () => {
    expect([...areasOf(['a/b/X.java', 'a/c/Y.java', 'Z.java'])]).toEqual([['a/b', 'a/b'], ['a/c', 'a/c'], ['', '.']])
  })
  it('puts the smallest into the folder above them when they do not', () => {
    const area = areasOf([...many('app/web', 9), ...many('app/data', 8), ...many('app/data/x', 1), ...many('app/data/y', 2)], 3)
    expect(new Set(area.values()).size).toBeLessThanOrEqual(3)
    expect(area.get('app/data/x')).toBe('app/data')
    expect(area.get('app/web')).toBe('app/web')
  })
  it('always ends up with few enough, and loses nobody', () => {
    const paths = Array.from({ length: 300 }, (_, i) => many(`m${i}/src/main/java/com/x/m${i}`, 1 + (i % 7))).flat()
    const area = areasOf(paths)
    expect(area.size).toBe(300)
    expect(new Set(area.values()).size).toBeLessThanOrEqual(MOST)
  })
  it('tells areas with the same name apart by what differs', () => {
    expect([...namesOf(['shop/api', 'bank/api', 'bank/web']).values()]).toEqual(['shop api', 'bank api', 'web'])
    expect([...namesOf(['core/src/main/java/x/http', 'testing/src/main/java/x/http', 'core/src/main/java/x/ws']).values()]).toEqual(['core http', 'testing', 'ws'])
    expect([...namesOf(['lib/src/main/kotlin/p', 'lib/src/jvmMain/kotlin/p']).values()]).toHaveLength(2)
    expect(new Set(namesOf(['a/x', 'b/x', 'a/b/x', '.']).values()).size).toBe(4)
  })
  it('gives each file its own area when one folder has nearly all of them', () => {
    const { of, all } = areaFinder(['lib/__init__.py', 'lib/api.py', 'lib/models.py', 'lib/utils.py', 'setup/x.py'])
    expect([...namesOf(all).values()]).toEqual(['lib', 'api', 'models', 'utils', 'setup'])
    expect(of('lib/api.py')).toBe('lib/api.py')
    expect(areaFinder([...many('a', 60), ...many('b', 2)]).all).toEqual(new Set(['a', 'b']))
  })
  it('leaves the brackets of a site’s folders out of names', () => {
    expect([...namesOf(['app/(shop)', 'app/cart/[id]', 'app/(shop)/list']).values()]).toEqual(['shop', 'cart', 'list'])
  })
})
