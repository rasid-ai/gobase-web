import { describe, expect, it } from 'vitest'

import { MAX_ATTRIBUTES, MAX_VALUE_CHARS, featureForAsk } from './askFeature'

const ASSET = '11111111-1111-1111-1111-111111111111'

describe('featureForAsk', () => {
  it('keeps plain values as they are, in the file order', () => {
    const feature = featureForAsk(ASSET, { name: 'Hariri school', floors: 3, open: false })

    expect(feature).toEqual({
      asset_id: ASSET,
      properties: { name: 'Hariri school', floors: 3, open: false },
    })
    expect(Object.keys(feature.properties ?? {})).toEqual(['name', 'floors', 'open'])
  })

  it('leaves out attributes that say nothing', () => {
    const feature = featureForAsk(ASSET, { a: null, b: '', c: undefined, d: NaN, e: 0 })

    expect(feature.properties).toEqual({ e: 0 })
  })

  it('sends a list or an object as its JSON text', () => {
    const feature = featureForAsk(ASSET, { tags: ['a', 'b'], more: { k: 1 } })

    expect(feature.properties).toEqual({ tags: '["a","b"]', more: '{"k":1}' })
  })

  it('cuts long text to the cap, ending with an ellipsis', () => {
    const feature = featureForAsk(ASSET, { note: 'x'.repeat(500) })

    const note = feature.properties?.note as string
    expect(note).toHaveLength(MAX_VALUE_CHARS)
    expect(note.endsWith('…')).toBe(true)
  })

  it('keeps only the first attributes up to the cap, and skips a name too long', () => {
    const many = Object.fromEntries(
      Array.from({ length: 60 }, (_, index) => [`c${index}`, index + 1]),
    )
    const feature = featureForAsk(ASSET, { ['k'.repeat(101)]: 'v', ...many })

    const keys = Object.keys(feature.properties ?? {})
    expect(keys).toHaveLength(MAX_ATTRIBUTES)
    expect(keys[0]).toBe('c0')
    expect(keys[MAX_ATTRIBUTES - 1]).toBe(`c${MAX_ATTRIBUTES - 1}`)
  })
})
