import { describe, expect, it } from 'vitest'

import { layerColors } from './mapTokens'

const PALETTE = ['c1', 'c2', 'c3', 'c4']

describe('layerColors', () => {
  it('gives every layer its own colour while the palette lasts', () => {
    const ids = ['a-1', 'b-2', 'c-3', 'd-4']
    const colors = layerColors(ids, PALETTE)
    expect(new Set(ids.map((id) => colors.get(id))).size).toBe(4)
  })

  it('keeps a layer on the same colour when others come and go', () => {
    const alone = layerColors(['a-1'], PALETTE).get('a-1')
    expect(layerColors(['a-1', 'b-2'], PALETTE).get('a-1')).toBe(alone)
  })

  it('reuses colours once there are more layers than colours', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f']
    const colors = layerColors(ids, PALETTE)
    expect(ids.every((id) => PALETTE.includes(colors.get(id)!))).toBe(true)
  })

  it('returns no colours for an empty palette', () => {
    expect(layerColors(['a'], []).size).toBe(0)
  })
})
