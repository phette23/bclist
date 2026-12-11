import { historyUrl, scrapeHistoryPage } from './catalog.js'
import { emptyHistory } from './store.js'

/**
 * Paginate through checkout history and persist each page to the store
 * @param {object} catalog - catalog session from openCatalog
 * @param {object} config
 * @param {object} store - history store from openStore
 * @param {object} [options]
 * @param {Function} [options.scrape]
 * @param {Function} [options.log]
 * @param {Function} [options.setStage]
 * @returns {Promise<void>}
 * @throws {Error} if pagination repeats a previously scraped page
 */
export async function crawlHistory(catalog, config, store, { scrape = scrapeHistoryPage, log = console.log, setStage = () => {} } = {}) {
  const seenPages = new Set()
  for (let pageNumber = 1; pageNumber <= config.maxPages; pageNumber++) {
    setStage(`history page ${pageNumber}`)
    if (pageNumber > 1) await catalog.navigate(historyUrl(config, pageNumber))
    const result = await scrape(catalog.page, config)
    const fingerprint = JSON.stringify(result.rows)
    if (seenPages.has(fingerprint)) throw new Error('Pagination repeated a page; verify nextPage selector and page URL behavior')
    seenPages.add(fingerprint)
    // Keep the old snapshot until the first page has been extracted successfully.
    if (pageNumber === 1) Object.assign(store.data, emptyHistory(config.slug))
    store.data.items.push(...result.rows)
    store.data.totalItems = store.data.items.length
    store.data.totalPages = pageNumber
    store.data.historyComplete = !result.hasNext
    store.data.scrapedAt = new Date().toISOString()
    await store.save()
    log(`Saved history page ${pageNumber}: ${result.rows.length} checkouts`)
    if (!result.hasNext) break
  }
}
