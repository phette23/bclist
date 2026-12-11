import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { catalogUrl, clearSession, historyUrl, createNavigation } from '../src/catalog.js'
import { positiveInteger, credentials, loadConfig } from '../src/config.js'
import { openStore, readJson, emptyHistory, saveJson, migrateHistory } from '../src/store.js'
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
  assert.deepEqual(requests, [2, 3, 4].map(pageNumber => historyUrl(config, pageNumber)))
  assert.deepEqual(checkpoints.map(data => data.totalItems), [50, 100, 150, 153])
  assert.equal(store.data.totalPages, 4)
  assert.equal(store.data.items.length, 153)
  assert.equal(store.data.historyComplete, true)
  assert.equal('pages' in store.data, false)
})


test('pagination rejects malformed grouping, unsafe numbers, and invalid ranges', () => {
  for (const label of [null, '', '0 to 10 of 20 items', '10 to 1 of 20 items', '1 to 1,00 of 200 items', '1 to 10 of 9007199254740993 items']) {
    assert.equal(parsePaginationLabel(label), null)
  }
  assert.deepEqual(parsePaginationLabel('1 to 1 of 1 item'), { start: 1, end: 1, total: 1, hasNext: false })
})

test('overlapping credentials are fully redacted', () => {
  registerSecret('overlap-prefix')
  registerSecret('overlap-prefix-sensitive-suffix')
  assert.equal(formatError(new Error('overlap-prefix-sensitive-suffix'), 'login'), 'Run failed during login: [redacted]')
})

test('configuration validates the slug and supports zero navigation delay', async () => {
  for (const slug of [undefined, '../other', 'UPPER', 'bad--slug']) {
    await assert.rejects(loadConfig({ BCLIST_SLUG: slug }), /library slug/)
  }
  const config = await loadConfig({ BCLIST_SLUG: 'example', BCLIST_DELAY_MS: '0', BCLIST_MAX_PAGES: '2', BCLIST_HEADLESS: 'false' })
  assert.equal(config.delayMs, 0)
  assert.equal(config.maxPages, 2)
  assert.equal(config.headless, false)
  assert.equal(config.baseUrl, 'https://example.bibliocommons.com')
  for (const value of ['Infinity', '9007199254740992', '-1']) {
    assert.throws(() => positiveInteger(value, 1, 'limit'))
  }
})

test('navigation handles successful, absent, failed, and rejected responses', async () => {
  const requests = []
  let response = { ok: () => true }
  const navigate = createNavigation({ goto: async (url, options) => {
    requests.push({ url, options })
    return response
  } }, 0)
  await navigate('https://example.com')
  response = null
  await navigate('https://example.com')
  response = { ok: () => false, status: () => 503 }
  await assert.rejects(navigate('https://example.com'), /HTTP 503/)
  assert.deepEqual(requests[0].options, { waitUntil: 'domcontentloaded' })
  const rejected = createNavigation({ goto: async () => { throw new Error('network failure') } }, 0)
  await assert.rejects(rejected('https://example.com'), /network failure/)
})

test('storage preserves valid snapshots and rejects corrupt or mismatched data', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'bclist-'))
  try {
    const path = join(directory, 'history.json')
    assert.equal(await readJson(path, 'missing'), 'missing')
    const store = await openStore({ dataDir: directory, slug: 'example' })
    await store.save()
    assert.deepEqual(await readJson(path), emptyHistory('example'))
    assert.equal((await stat(path)).mode & 0o777, 0o600)
    await assert.rejects(openStore({ dataDir: directory, slug: 'other' }), /slug/)
    await writeFile(path, '{broken')
    await assert.rejects(readJson(path), SyntaxError)
    assert.throws(() => migrateHistory({ schemaVersion: 3 }), /Unsupported/)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('crawl retains the previous snapshot when the first scrape fails', async () => {
  const previous = { ...emptyHistory('example'), items: [{ title: 'Previous' }], totalItems: 1 }
  const store = { data: structuredClone(previous), save: async () => assert.fail('must not save') }
  await assert.rejects(crawlHistory({ page: {} }, { slug: 'example', maxPages: 2 }, store, {
    scrape: async () => { throw new Error('scrape failed') }, log: () => {}
  }), /scrape failed/)
  assert.deepEqual(store.data, previous)
})

test('crawl stops repeated pages without overwriting the last checkpoint', async () => {
  const checkpoints = []
  const store = { data: emptyHistory('example'), save: async () => checkpoints.push(structuredClone(store.data)) }
  await assert.rejects(crawlHistory({ page: {}, navigate: async () => {} }, {
    slug: 'example', baseUrl: 'https://example.com', maxPages: 3
  }, store, {
    scrape: async () => ({ rows: [{ title: 'Repeated' }], hasNext: true }), log: () => {}
  }), /Pagination repeated/)
  assert.equal(checkpoints.length, 1)
  assert.deepEqual(store.data, checkpoints[0])
})

test('limited crawls remain incomplete and empty history completes', async () => {
  for (const isEmpty of [false, true]) {
    let saves = 0
    const store = { data: emptyHistory('example'), save: async () => { saves++ } }
    await crawlHistory({ page: {}, navigate: async () => assert.fail('must not navigate') }, {
      slug: 'example', maxPages: 1
    }, store, {
      scrape: async () => ({ rows: isEmpty ? [] : [{ title: 'Book' }], hasNext: !isEmpty }), log: () => {}
    })
    assert.equal(saves, 1)
    assert.equal(store.data.historyComplete, isEmpty)
    assert.equal(store.data.totalItems, isEmpty ? 0 : 1)
  }
})

test('catalogUrl strips fragments and rejects non-record paths on the same origin', () => {
  assert.equal(catalogUrl('https://example.bibliocommons.com', '/v2/record/S1C2?x=1#top'), 'https://example.bibliocommons.com/v2/record/S1C2')
  for (const href of ['/user/login', '/v2/record/', '/v2/recentlyreturned']) {
    assert.throws(() => catalogUrl('https://example.bibliocommons.com', href), /Unexpected catalog item URL/)
  }
})

test('navigation waits at least delayMs between consecutive requests', async () => {
  const timestamps = []
  const navigate = createNavigation({
    goto: async () => {
      timestamps.push(Date.now())
      return { ok: () => true }
    }
  }, 40)

  await navigate('https://example.com/1')
  await navigate('https://example.com/2')
  assert.ok(timestamps[1] - timestamps[0] >= 35, `expected >= 35ms delay, got ${timestamps[1] - timestamps[0]}ms`)
})

test('display info parses alternate separators, trailing punctuation, year-only, and non-trailing years', () => {
  assert.deepEqual(parseDisplayInfo('2024'), { displayInfoPrimary: '2024', contentType: null, publishingYear: '2024' })
  assert.deepEqual(parseDisplayInfo('Large Print · 2021.'), { displayInfoPrimary: 'Large Print · 2021.', contentType: 'Large Print', publishingYear: '2021' })
  assert.deepEqual(parseDisplayInfo('Audiobook | 2019,'), { displayInfoPrimary: 'Audiobook | 2019,', contentType: 'Audiobook', publishingYear: '2019' })
  assert.deepEqual(parseDisplayInfo('1984 Edition'), { displayInfoPrimary: '1984 Edition', contentType: '1984 Edition', publishingYear: null })
  assert.deepEqual(parseDisplayInfo('   '), { displayInfoPrimary: null, contentType: null, publishingYear: null })
})

test('configuration defaults and data directory override', async () => {
  const defaults = await loadConfig({ BCLIST_SLUG: 'my-lib' })
  assert.equal(defaults.delayMs, 2000)
  assert.equal(defaults.maxPages, Infinity)
  assert.equal(defaults.headless, true)
  assert.equal(defaults.keepSession, false)
  assert.equal(defaults.dataDir.endsWith(join('data', 'my-lib')), true)

  const custom = await loadConfig({ BCLIST_SLUG: 'my-lib', BCLIST_DATA_DIR: '/tmp/custom-bclist', BCLIST_KEEP_SESSION: 'true' })
  assert.equal(custom.dataDir, join('/tmp/custom-bclist', 'my-lib'))
  assert.equal(custom.keepSession, true)
  assert.equal(positiveInteger(undefined, 42, 'delay', 0), 42)
  assert.equal(positiveInteger('0', 42, 'delay', 0), 0)
})

test('clearSession deletes session.json without touching other files or failing when absent', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'bclist-session-'))
  try {
    const sessionPath = join(directory, 'session.json')
    const historyPath = join(directory, 'history.json')
    await clearSession(directory)
    await writeFile(sessionPath, '{}')
    await writeFile(historyPath, '{}')
    await clearSession(directory)
    assert.equal(await readJson(sessionPath, 'missing'), 'missing')
    assert.deepEqual(await readJson(historyPath), {})
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('credentials accept REF fallbacks, require password, and register secrets for redaction', async () => {
  await assert.rejects(credentials({ BCLIST_USERNAME: 'reader' }), /PASSWORD/)

  const resolved = await credentials({ BCLIST_USERNAME_REF: 'ref-reader-88', BCLIST_PASSWORD_REF: 'ref-pass-99' })
  assert.deepEqual(resolved, { username: 'ref-reader-88', password: 'ref-pass-99' })
  assert.equal(formatError(new Error('failed for ref-reader-88 / ref-pass-99'), 'login'), 'Run failed during login: failed for [redacted] / [redacted]')
})

test('formatError handles non-Error values and ignores empty secrets', () => {
  registerSecret('')
  registerSecret(undefined)
  assert.equal(formatError('plain failure', 'setup'), 'Run failed during setup: plain failure')
})

test('migrateHistory orders numeric v1 pages, preserves latest scrapedAt, and passes v2 through unchanged', () => {
  const v1 = {
    schemaVersion: 1,
    slug: 'example',
    pages: {
      10: { scrapedAt: '2026-10-10T00:00:00.000Z', rows: [{ title: 'Page 10' }] },
      2: { scrapedAt: '2026-10-02T00:00:00.000Z', rows: [{ title: 'Page 2' }] }
    }
  }
  const migrated = migrateHistory(v1)
  assert.deepEqual(migrated.items.map(item => item.title), ['Page 2', 'Page 10'])
  assert.equal(migrated.totalPages, 2)
  assert.equal(migrated.historyComplete, false)
  assert.equal(migrated.scrapedAt, '2026-10-10T00:00:00.000Z')

  assert.equal(migrateHistory(migrated), migrated)
  assert.throws(() => migrateHistory({ schemaVersion: 1, slug: 'example' }), /Unsupported/)
})

test('crawlHistory reports stage updates and log messages per page', async () => {
  const stages = []
  const logs = []
  const store = { data: emptyHistory('example'), save: async () => {} }
  let pageNumber = 0

  await crawlHistory(
    { page: {}, navigate: async () => {} },
    { slug: 'example', baseUrl: 'https://example.bibliocommons.com', maxPages: 2 },
    store,
    {
      scrape: async () => {
        pageNumber++
        return { rows: [{ title: `Book ${pageNumber}` }], hasNext: pageNumber < 2 }
      },
      setStage: value => stages.push(value),
      log: message => logs.push(message)
    }
  )

  assert.deepEqual(stages, ['history page 1', 'history page 2'])
  assert.deepEqual(logs, ['Saved history page 1: 1 checkouts', 'Saved history page 2: 1 checkouts'])
})
