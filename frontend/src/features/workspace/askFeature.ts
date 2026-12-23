import type { AskFeatureRequest } from '@/api/generated/model'

/**
 * The caps the backend puts on a clicked feature's attributes
 * (docs/adr/043). A request over them is refused, so the feature is cut to
 * them here.
 */
export const MAX_ATTRIBUTES = 40
export const MAX_KEY_CHARS = 100
export const MAX_VALUE_CHARS = 200

type Plain = string | number | boolean

/**
 * A clicked feature as Ask sends it: the asset it belongs to and its
 * attributes, as plain values.
 *
 * Empty attributes are left out: they say nothing, and the room goes to the
 * ones that do. A value that is not plain (a list, an object) is sent as its
 * JSON text. Long text is cut and ends with "…". The first 40 attributes are
 * kept, in the file's order.
 */
export function featureForAsk(
  assetId: string,
  properties: Record<string, unknown>,
): AskFeatureRequest {
  const kept: Record<string, Plain> = {}
  let count = 0
  for (const [key, value] of Object.entries(properties)) {
    if (count >= MAX_ATTRIBUTES) break
    if (!key || key.length > MAX_KEY_CHARS) continue
    const plain = plainValue(value)
    if (plain === null) continue
    kept[key] = plain
    count += 1
  }
  return { asset_id: assetId, properties: kept }
}

function plainValue(value: unknown): Plain | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  if (!text) return null
  return text.length <= MAX_VALUE_CHARS ? text : text.slice(0, MAX_VALUE_CHARS - 1) + '…'
}
