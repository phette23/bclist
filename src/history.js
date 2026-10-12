export function parsePaginationLabel(label) {
  const match = label?.match(/^\s*([\d,]+)\s+to\s+([\d,]+)\s+of\s+([\d,]+)\s+items?\s*$/i)
  if (!match) return null
  const [start, end, total] = match.slice(1).map(value => Number(value.replaceAll(',', '')))
  if (start < 1 || end < start || total < end) return null
  return { start, end, total, hasNext: end < total }
}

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
