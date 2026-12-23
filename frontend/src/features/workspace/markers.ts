import type { Feature, FeatureCollection, Geometry, Position } from 'geojson'

import { boundsOf } from './layers'

/**
 * One point per polygon or line of a drawn layer, for when the map is zoomed
 * out (docs/adr/037).
 *
 * A building is 10–20 m across: below zoom 13 it is smaller than a pixel and
 * MapLibre draws almost nothing. A small dot per shape keeps every feature
 * the layer counts visible, as a density, until the shapes themselves are
 * big enough to see. Points are left out: their pins already show.
 *
 * A polygon's dot is the centre of its bounding box; a line's is its middle
 * vertex, so it sits on the line.
 */
export function markerPoints(collection: FeatureCollection): FeatureCollection {
  const features: Feature[] = []
  for (const feature of collection.features) {
    const at = markerOf(feature.geometry)
    if (at)
      features.push({
        type: 'Feature',
        properties: {},
        geometry: { type: 'Point', coordinates: at },
      })
  }
  return { type: 'FeatureCollection', features }
}

function markerOf(geometry: Geometry | null): Position | null {
  if (!geometry) return null
  switch (geometry.type) {
    case 'Polygon':
    case 'MultiPolygon': {
      const box = boundsOf(geometry)
      return box ? [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] : null
    }
    case 'LineString':
      return middle(geometry.coordinates)
    case 'MultiLineString': {
      // The longest part, by vertex count, so the dot is on the main line.
      const longest = geometry.coordinates.reduce<Position[]>(
        (best, part) => (part.length > best.length ? part : best),
        [],
      )
      return middle(longest)
    }
    default:
      return null
  }
}

function middle(line: Position[]): Position | null {
  return line.length > 0 ? line[Math.floor(line.length / 2)] : null
}
