import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { catalogUrl, historyUrl } from '../src/catalog.js'
import { positiveInteger, credentials } from '../src/config.js'
import { openStore, readJson, emptyHistory } from '../src/store.js'
import { crawlHistory } from '../src/crawl.js'
import { formatError, registerSecret } from '../src/errors.js'
import { parseDisplayInfo, parsePaginationLabel } from '../src/history.js'

test('pagination stops at the recorded final page even if the next wrapper remains', () => {
  assert.equal(parsePaginationLabel('101 to 150 of 153 items').hasNext, true)
  assert.deepEqual(parsePaginationLabel('151 to 153 of 153 items'), { start: 151, end: 153, total: 153, hasNext: false })
  assert.equal(parsePaginationLabel('951 to 1,000 of 1,000 items').hasNext, false)
  assert.equal(parsePaginationLabel('unknown label'), null)
  assert.equal(parsePaginationLabel('151 to 154 of 153 items'), null)
})

test('display information preserves year as a string and handles missing years', () => {
  assert.deepEqual(parseDisplayInfo('Music CD, 2002'), { displayInfoPrimary: 'Music CD, 2002', contentType: 'Music CD', publishingYear: '2002' })
  assert.equal(parseDisplayInfo('Book\n2024').publishingYear, '2024')
  assert.equal(parseDisplayInfo('DVD').contentType, 'DVD')
  assert.equal(parseDisplayInfo('DVD').publishingYear, null)
  assert.equal(parseDisplayInfo(null).contentType, null)
})

test('failure diagnostics include stage and redact resolved credentials', () => {
  registerSecret('private-test-password')
  assert.equal(formatError(new Error('Cannot fill private-test-password\nCall log:\nsecret form details'), 'submitting login'), 'Run failed during submitting login: Cannot fill [redacted]')
  assert.equal(formatError(new Error('Browser closed\nBrowser logs:\nlaunch arguments'), 'launching Chromium'), 'Run failed during launching Chromium: Browser closed')
})

test('pagination and item URLs stay in the configured library', () => {
  assert.equal(historyUrl({ baseUrl: 'https://example.bibliocommons.com' }, 3), 'https://example.bibliocommons.com/v2/recentlyreturned?page=3')
  assert.equal(catalogUrl('https://example.bibliocommons.com', '/v2/record/S1C2?x=1'), 'https://example.bibliocommons.com/v2/record/S1C2')
  assert.throws(() => catalogUrl('https://example.bibliocommons.com', 'https://other.example/v2/record/S1C2'))
})

test('invalid crawl limits are rejected', () => {
  assert.equal(positiveInteger('', Infinity, 'limit'), Infinity)
  for (const value of ['-1', '0', '1.2', 'no']) assert.throws(() => positiveInteger(value, Infinity, 'limit'))
})

test('environment credentials and missing credentials', async () => {
  assert.deepEqual(await credentials({ BCLIST_USERNAME: 'reader', BCLIST_PASSWORD: 'secret' }), { username: 'reader', password: 'secret' })
  await assert.rejects(credentials({}), /USERNAME/)
})

test('JSON migration flattens checkouts and discards text and hydration', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'bclist-'))
  try {
    const { saveJson } = await import('../src/store.js')
    await saveJson(join(directory, 'history.json'), {
      schemaVersion: 1, slug: 'example', historyComplete: true,
      pages: { 1: { rows: [{ itemUrl: 'same', title: 'Book', text: 'blob' }, { itemUrl: 'same', title: 'Book', text: 'blob' }] } },
      items: { same: { description: 'old hydration' } }
    })
    await openStore({ dataDir: directory, slug: 'example' })
    const loaded = await readJson(join(directory, 'history.json'))
    assert.equal(loaded.items.length, 2)
    assert.equal(loaded.totalItems, 2)
    assert.equal(loaded.totalPages, 1)
    assert.equal(loaded.historyComplete, true)
    assert.equal('text' in loaded.items[0], false)
    assert.equal('pages' in loaded, false)
    assert.equal('description' in loaded.items[0], false)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('crawl visits only history pages and checkpoints a flat items array', async () => {
  const requests = []
  const checkpoints = []
  const config = { slug: 'example', baseUrl: 'https://example.bibliocommons.com', maxPages: Infinity }
  const catalog = { page: {}, navigate: async url => requests.push(url) }
  const store = { data: emptyHistory(config.slug), save: async () => checkpoints.push(structuredClone(store.data)) }
  let page = 0
  await crawlHistory(catalog, config, store, {
    scrape: async () => {
      page++
      return { rows: Array.from({ length: page === 4 ? 3 : 50 }, () => ({ title: 'Book', returnedDate: `2026-10-0${page}`, itemUrl: `${config.baseUrl}/v2/record/same` })), hasNext: page < 4 }
    },
    log: () => {}
  })
  assert.deepEqual(requests, [2, 3, 4].map(page => historyUrl(config, page)))
  assert.deepEqual(checkpoints.map(data => data.totalItems), [50, 100, 150, 153])
  assert.equal(store.data.totalPages, 4)
  assert.equal(store.data.items.length, 153)
  assert.equal(store.data.historyComplete, true)
  assert.equal('pages' in store.data, false)
})
