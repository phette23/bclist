import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function readJson(path, fallback) {
  try { return JSON.parse(await readFile(path, 'utf8')) }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error }
}

export async function saveJson(path, value) {
  await writeFile(`${path}.tmp`, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  await rename(`${path}.tmp`, path)
}

export function emptyHistory(slug) {
  return { schemaVersion: 2, slug, totalItems: 0, totalPages: 0, historyComplete: false, scrapedAt: null, items: [] }
}

export function migrateHistory(data) {
  if (data.schemaVersion === 2 && Array.isArray(data.items)) return data
  if (data.schemaVersion !== 1 || !data.pages) throw new Error('Unsupported history JSON structure')
  const pages = Object.entries(data.pages).sort(([a], [b]) => Number(a) - Number(b)).map(([, page]) => page)
  const items = pages.flatMap(page => page.rows.map(({ text: _text, ...item }) => item))
  return {
    ...emptyHistory(data.slug),
    totalItems: items.length,
    totalPages: pages.length,
    historyComplete: data.historyComplete === true,
    scrapedAt: pages.at(-1)?.scrapedAt || null,
    items
  }
}

export async function openStore(config) {
  await mkdir(config.dataDir, { recursive: true, mode: 0o700 })
  const path = join(config.dataDir, 'history.json')
  const previous = await readJson(path, emptyHistory(config.slug))
  const data = migrateHistory(previous)
  if (data.slug !== config.slug) throw new Error('Stored library slug does not match configuration')
  if (data !== previous) await saveJson(path, data)
  return { data, save: () => saveJson(path, data) }
}
