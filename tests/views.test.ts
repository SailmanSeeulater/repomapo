import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildIndex } from '../src/data/index'
import { buildModel } from '../src/data/model'
import { hashTo, PLAIN, thingIn } from '../src/views/links'
import { beginnings } from '../src/views/map/trip'
import { recordingOf } from '../src/views/timeline/recording'

const model = buildModel(buildIndex(JSON.parse(readFileSync('public/data/sample.json', 'utf8')), 'sample'), [])

describe('the plain views', () => {
  it('stay with the same thing from one view to the next', () => {
    expect(model.things.length).toBeGreaterThan(1)
    for (const { view } of PLAIN) {
      for (const t of model.things) expect(thingIn(view, hashTo(view, t, model), model)).toBe(t)
      expect(hashTo(view, null, model)).toBe('')
      expect(thingIn(view, '', model)).toBeNull()
      expect(thingIn(view, '#%E0%A4%A', model)).toBeNull()
    }
  })

  it('have something to begin with when nothing was recorded', () => {
    expect(model.stats.runs).toBe(0)
    expect(beginnings(model).length).toBeGreaterThan(0)
    expect(recordingOf(model)).toBeNull()
  })
})
