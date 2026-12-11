import { describe, test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { scrapeHistoryPage } from '../src/catalog.js'
import { captureDiagnostics } from '../src/diagnostics.js'

const selectors = JSON.parse(await readFile(new URL('../src/selectors.json', import.meta.url), 'utf8'))
const baseConfig = { baseUrl: 'https://example.bibliocommons.com', selectors }

const readFixture = name => readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')

describe('Bibliocommons DOM scraping and diagnostics', () => {
  let browser
  let page

  before(async () => {
    browser = await chromium.launch({ headless: true })
    page = await browser.newPage()
    page.setDefaultTimeout(2000)
  })

  after(async () => {
    await browser?.close()
  })

  test('scrapeHistoryPage extracts full and minimal checkout rows from a Bibliocommons page', async () => {
    await page.setContent(await readFixture('history-page.html'))
    const result = await scrapeHistoryPage(page, baseConfig)

    assert.equal(result.hasNext, true)
    assert.equal(result.paginationLabel, '1 to 2 of 5 items')
    assert.deepEqual(result.pagination, { start: 1, end: 2, total: 5, hasNext: true })
    assert.deepEqual(result.rows, [
      {
        title: 'JavaScript',
        subtitle: "The Definitive Guide : Master the World's Most-used Programming Language",
        creator: 'Flanagan, David',
        displayInfoPrimary: 'Book, 2020',
        contentType: 'Book',
        publishingYear: '2020',
        edition: 'Seventh edition',
        returnedDate: '2026-09-14',
        itemUrl: 'https://example.bibliocommons.com/v2/record/S152C1735343'
      },
      {
        title: 'Minimal Record',
        subtitle: null,
        creator: null,
        displayInfoPrimary: 'DVD',
        contentType: 'DVD',
        publishingYear: null,
        edition: null,
        returnedDate: 'Sep 02, 2026',
        itemUrl: 'https://example.bibliocommons.com/v2/record/S152C2018658'
      }
    ])
  })

  test('scrapeHistoryPage stops on the final page and handles empty history', async () => {
    await page.setContent(await readFixture('history-final.html'))
    const finalPage = await scrapeHistoryPage(page, baseConfig)

    assert.equal(finalPage.hasNext, false)
    assert.deepEqual(finalPage.pagination, { start: 5, end: 5, total: 5, hasNext: false })
    assert.equal(finalPage.rows.length, 1)
    assert.equal(finalPage.rows[0].itemUrl, 'https://example.bibliocommons.com/v2/record/S152C2069365')

    await page.setContent(await readFixture('history-empty.html'))
    const emptyPage = await scrapeHistoryPage(page, baseConfig)

    assert.deepEqual(emptyPage, { rows: [], hasNext: false, paginationLabel: null, pagination: null })
  })

  test('scrapeHistoryPage trusts pagination label over next-page control and falls back when label is unparseable', async () => {
    const row = `
      <div class="item-row item-header">
        <a href="/v2/record/S1C1"><span class="cp-title"><span class="title-content">Book</span></span></a>
      </div>`

    // Pagination label says final page even though next chevron still contains an active link.
    await page.setContent(`
      ${row}
      <nav class="cp-pagination">
        <span class="cp-pagination-label">5 to 5 of 5 items</span>
        <span class="cp-pagination-item pagination__next-chevron"><a href="/v2/recentlyreturned?page=2">Next</a></span>
      </nav>`)
    assert.equal((await scrapeHistoryPage(page, baseConfig)).hasNext, false)

    // Unparseable label falls back to visible, enabled next control.
    await page.setContent(`
      ${row}
      <nav class="cp-pagination">
        <span class="cp-pagination-label">Page 1</span>
        <span class="cp-pagination-item pagination__next-chevron"><button type="button">Next</button></span>
      </nav>`)
    assert.equal((await scrapeHistoryPage(page, baseConfig)).hasNext, true)

    // Disabled or hidden next controls do not trigger pagination.
    const inactiveControls = [
      '<span class="cp-pagination-item pagination__next-chevron"><a href="/p2" aria-disabled="true">Next</a></span>',
      '<span class="cp-pagination-item pagination__next-chevron"><button disabled>Next</button></span>',
      '<span class="cp-pagination-item pagination__next-chevron disabled"><a href="/p2">Next</a></span>',
      '<span class="cp-pagination-item pagination__next-chevron is-disabled"><a href="/p2">Next</a></span>',
      '<span class="cp-pagination-item pagination__next-chevron" style="display:none"><a href="/p2">Next</a></span>',
      '<span class="cp-pagination-item pagination__next-chevron" style="visibility:hidden"><a href="/p2">Next</a></span>',
      '<span class="cp-pagination-item pagination__next-chevron pagination-item--disabled"><span>Next</span></span>'
    ]

    for (const control of inactiveControls) {
      await page.setContent(`${row}<nav class="cp-pagination">${control}</nav>`)
      assert.equal((await scrapeHistoryPage(page, baseConfig)).hasNext, false, `expected inactive control: ${control}`)
    }
  })

  test('scrapeHistoryPage rejects broken rows and contradictory or unrecognized page states', async () => {
    await page.setContent(`
      <div class="item-row item-header">
        <span class="cp-title"><span class="title-content">No Link</span></span>
      </div>`)
    await assert.rejects(scrapeHistoryPage(page, baseConfig), /no catalog link/)

    await page.setContent(`
      <nav class="cp-pagination"><span class="cp-pagination-label">1 to 1 of 1 item</span></nav>
      <div class="item-row item-header">
        <a href="/v2/record/S1C1"><span class="cp-title"><span class="title-content">   </span></span></a>
      </div>`)
    await assert.rejects(scrapeHistoryPage(page, baseConfig), /no title content/)

    await page.setContent('<nav class="cp-pagination"><span class="cp-pagination-label">0 items</span></nav>')
    await assert.rejects(scrapeHistoryPage(page, baseConfig), /No history rows/)

    await page.setContent(`
      <div class="item-row item-header">
        <a href="/v2/record/S1C1"><span class="cp-title"><span class="title-content">Book</span></span></a>
      </div>
      <div class="cp-recentlyreturned-empty-content-panel">Empty</div>`)
    await assert.rejects(scrapeHistoryPage(page, baseConfig), /both checkout rows and an empty-history panel/)
  })

  test('captureDiagnostics saves sanitized structure, selector counts, and record link ancestors', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'bclist-diag-'))
    const html = await readFixture('history-page.html')
    const url = 'https://example.bibliocommons.com/v2/recentlyreturned?page=1&secret=do-not-keep'

    await page.route(url, route => route.fulfill({ contentType: 'text/html', body: html }))

    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' })
      const config = {
        dataDir: directory,
        selectors: { ...selectors, broken: 'div > > span' }
      }

      const savedPath = await captureDiagnostics(page, config)
      assert.equal(savedPath, join(directory, 'diagnostics.json'))
      assert.equal((await stat(savedPath)).mode & 0o777, 0o600)

      const raw = await readFile(savedPath, 'utf8')
      const snapshot = JSON.parse(raw)

      assert.equal(snapshot.location, 'https://example.bibliocommons.com/v2/recentlyreturned')
      assert.deepEqual(snapshot.matches.historyRow, { selector: selectors.historyRow, total: 2, visible: 2 })
      assert.deepEqual(snapshot.matches.password, { selector: selectors.password, total: 1, visible: 0 })
      assert.deepEqual(snapshot.matches.broken, { selector: 'div > > span', invalid: true })
      assert.equal(snapshot.itemLinks.length, 2)
      assert.equal(snapshot.itemLinks[0].element.dataKey, 'bib-title')
      assert.ok(snapshot.itemLinks[0].ancestors.length > 0 && snapshot.itemLinks[0].ancestors.length <= 8)
      assert.equal(snapshot.elements.some(element => ['script', 'style'].includes(element.tag)), false)

      // Structural diagnostics must never leak text content, input values, scripts, or query strings.
      for (const forbidden of ['JavaScript', 'Flanagan', 'do-not-leak-me', 'should-not-appear-in-diagnostics', 'do-not-keep']) {
        assert.equal(raw.includes(forbidden), false, `diagnostics leaked: ${forbidden}`)
      }
    } finally {
      await page.unroute(url)
      await rm(directory, { recursive: true, force: true })
    }
  })
})
