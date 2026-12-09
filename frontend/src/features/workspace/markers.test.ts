import type { FeatureCollection, Geometry } from 'geojson'
import { describe, expect, it } from 'vitest'

import { markerPoints } from './markers'

const of = (...geometries: (Geometry | null)[]): FeatureCollection => ({
  type: 'FeatureCollection',
  features: geometries.map((geometry) => ({ type: 'Feature', properties: {}, geometry }) as never),
})

const at = (collection: FeatureCollection) =>
  collection.features.map((f) => (f.geometry as { coordinates: number[] }).coordinates)

describe('markerPoints (docs/adr/037)', () => {
  it('puts one dot at the centre of each polygon', () => {
    const square = {
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [2, 0],
          [2, 4],
          [0, 4],
          [0, 0],
        ],
      ],
    } as Geometry
    const two = {
      type: 'MultiPolygon',
      coordinates: [
        [
          [
            [10, 10],
            [11, 10],
            [11, 11],
            [10, 10],
          ],
        ],
        [
          [
            [13, 10],
            [14, 10],
            [14, 12],
            [13, 10],
          ],
        ],
      ],
    } as Geometry
    expect(at(markerPoints(of(square, two)))).toEqual([
      [1, 2],
      [12, 11],
    ])
  })

  it('puts a line’s dot on its middle vertex, the longest part of a multi-line', () => {
    const line = {
      type: 'LineString',
      coordinates: [
        [0, 0],
        [1, 1],
        [2, 2],
      ],
    } as Geometry
    const multi = {
      type: 'MultiLineString',
      coordinates: [
        [
          [0, 0],
          [1, 0],
        ],
        [
          [5, 5],
          [6, 6],
          [7, 7],
          [8, 8],
        ],
      ],
    } as Geometry
    expect(at(markerPoints(of(line, multi)))).toEqual([
      [1, 1],
      [7, 7],
    ])
  })

  it('leaves out points (they have pins) and empty geometries', () => {
    const point = { type: 'Point', coordinates: [1, 1] } as Geometry
    const empty = { type: 'LineString', coordinates: [] } as Geometry
    expect(markerPoints(of(point, empty, null)).features).toEqual([])
  })
})
