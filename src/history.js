/**
 * Parse a "X to Y of Z items" pagination label
 * @param {string|null|undefined} label
 * @returns {{ start: number, end: number, total: number, hasNext: boolean }|null}
 */
export function parsePaginationLabel(label) {
  const match = label?.match(/^\s*((?:\d{1,3}(?:,\d{3})+|\d+))\s+to\s+((?:\d{1,3}(?:,\d{3})+|\d+))\s+of\s+((?:\d{1,3}(?:,\d{3})+|\d+))\s+items?\s*$/i)
  if (!match) return null
  const [start, end, total] = match.slice(1).map(value => Number(value.replaceAll(',', '')))
  if (![start, end, total].every(Number.isSafeInteger) || start < 1 || end < start || total < end) return null
  return { start, end, total, hasNext: end < total }
}

/**
 * Split primary display info into content type and trailing publishing year
 * @param {string|null|undefined} value
 * @returns {{ displayInfoPrimary: string|null, contentType: string|null, publishingYear: string|null }}
 */
export function parseDisplayInfo(value) {
  const displayInfoPrimary = value?.trim() || null
  if (!displayInfoPrimary) return { displayInfoPrimary, contentType: null, publishingYear: null }
  const match = displayInfoPrimary.match(/(?:^|[\s,;·|])((?:\d{4}))(?:\s*[.,])?\s*$/)
  return {
    displayInfoPrimary,
    contentType: match ? displayInfoPrimary.slice(0, match.index).replace(/[\s,;·|]+$/, '') || null : displayInfoPrimary,
    publishingYear: match?.[1] || null
  }
}
