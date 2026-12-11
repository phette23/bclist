import { chmod, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { credentials } from './config.js'
import { readJson } from './store.js'
import { parseDisplayInfo, parsePaginationLabel } from './history.js'

/**
 * Return paginated URL
 * @param {object} config
 * @param {number} page
 * @returns {URL}
 */
export function historyUrl(config, page) {
  return `${config.baseUrl}/v2/recentlyreturned?page=${page}`
}

/**
 * Validated catalog URL
 * @param {URL} baseUrl
 * @param {string} href
 * @returns {URL}
 */
export function catalogUrl(baseUrl, href) {
  const url = new URL(href, baseUrl)
  if (url.origin !== new URL(baseUrl).origin || !/^\/v2\/record\/[^/]+/.test(url.pathname)) throw new Error('Unexpected catalog item URL')
  url.search = ''
  url.hash = ''
  return url.href
}

/**
 * Create a rate-limited navigation helper for a page
 * @param {object} page - Playwright page
 * @param {number} delayMs - minimum delay between navigations in ms
 * @returns {function(string): Promise<void>}
 */
export function createNavigation(page, delayMs) {
  let lastNavigation = 0
  return async url => {
    const wait = Math.max(0, lastNavigation + delayMs - Date.now())
    if (wait) await new Promise(resolve => { setTimeout(resolve, wait) })
    const response = await page.goto(url, { waitUntil: 'domcontentloaded' })
    lastNavigation = Date.now()
    if (response && !response.ok()) throw new Error(`Navigation failed with HTTP ${response.status()}; stopping crawl`)
  }
}

/**
 * Remove saved browser session state if present
 * @param {string} dataDir
 * @returns {Promise<void>}
 */
export async function clearSession(dataDir) {
  await rm(join(dataDir, 'session.json'), { force: true })
}

/**
 * Launch Chromium and set up a Bibliocommons session with auth and navigation helpers
 * @param {object} config
 * @returns {Promise<{ browser: object, page: object, navigate: Function, authenticate: Function, saveSession: Function }>}
 */
export async function openCatalog(config) {
  const { chromium } = await import('playwright')
  const statePath = join(config.dataDir, 'session.json')
  const storageState = await readJson(statePath, undefined)
  let browser
  try {
    browser = await chromium.launch({ headless: config.headless })
  } catch (error) {
    if (/MachPortRendezvousServer.*Permission denied/.test(error.message)) {
      throw new Error('The macOS execution sandbox denied Chromium startup (MachPortRendezvousServer: Permission denied)', { cause: error })
    }
    throw error
  }
  try {
    const context = await browser.newContext({ storageState })
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    const navigate = createNavigation(page, config.delayMs)
    const saveSession = async () => {
      await context.storageState({ path: statePath })
      await chmod(statePath, 0o600)
    }
    const authenticate = async (setStage = () => {}, { save = true } = {}) => {
      setStage('loading history to check authentication')
      await navigate(historyUrl(config, 1))
      // A visible password field identifies the login screen, including expired sessions.
      const passwordField = page.locator(config.selectors.password).first()
      try {
        await Promise.race([
          passwordField.waitFor({ state: 'visible' }),
          page.locator(config.selectors.historyReady).first().waitFor({ state: 'visible' })
        ])
      } catch {
        throw new Error('Cannot recognize login or authenticated history. Run inspect and verify src/selectors.json')
      }
      if (await passwordField.isVisible()) {
        setStage('resolving credentials')
        const { username, password } = await credentials(config.env)
        setStage('submitting login form')
        await page.locator(config.selectors.username).first().fill(username)
        await passwordField.fill(password)
        const loginForm = passwordField.locator('xpath=ancestor::form[1]')
        const submit = loginForm.locator(config.selectors.loginSubmit).filter({ visible: true })
        if (await submit.count() !== 1) throw new Error('Expected exactly one visible submit control in the password field’s login form')
        await submit.click()
        setStage('waiting for login completion')
        try {
          // A field disappearing during navigation is not proof that login succeeded.
          await page.waitForURL(url => !/\/user\/login\/?$/.test(url.pathname), { waitUntil: 'domcontentloaded', timeout: 30000 })
        } catch {
          throw new Error('Login did not leave the login page. Credentials may have been rejected or an additional login step may be required; inspect the saved diagnostics')
        }
        await navigate(historyUrl(config, 1))
        if (await passwordField.isVisible()) throw new Error('History redirected back to login; the login session was not accepted')
      }
      setStage('verifying authenticated history')
      await page.locator(config.selectors.historyReady).first().waitFor({ state: 'visible' })
      if (save) await saveSession()
    }
    return { browser, page, navigate, authenticate, saveSession }
  } catch (error) {
    await browser.close()
    throw error
  }
}

/**
 * Extract checkout rows and pagination state from the current history page
 * @param {object} page - Playwright page
 * @param {object} config
 * @returns {Promise<{ rows: object[], hasNext: boolean, paginationLabel: string|null, pagination: object|null }>}
 * @throws {Error} if required selectors or row data are missing
 */
export async function scrapeHistoryPage(page, config) {
  const selectors = config.selectors
  await page.locator(selectors.historyReady).first().waitFor({ state: 'visible' })
  const rows = await page.locator(selectors.historyRow).evaluateAll((elements, rowSelectors) => elements.map(element => {
    const link = element.querySelector(rowSelectors.itemLink)
    const title = element.querySelector(rowSelectors.historyTitle)
    const date = element.querySelector(rowSelectors.returnedDate)
    const text = selector => element.querySelector(selector)?.textContent?.trim() || null
    return {
      title: title?.textContent?.trim() || '',
      subtitle: text(rowSelectors.historySubtitle),
      creator: text(rowSelectors.creator),
      displayInfoPrimary: text(rowSelectors.displayInfoPrimary),
      edition: text(rowSelectors.edition),
      href: link?.getAttribute('href'),
      returnedDate: date?.getAttribute('datetime') || date?.textContent?.trim() || null,
    }
  }), selectors)
  if (rows.some(row => !row.href)) throw new Error('A history row has no catalog link; verify src/selectors.json')
  if (rows.some(row => !row.title)) throw new Error('A history row has no title content; verify src/selectors.json')
  const nextControls = page.locator(selectors.nextPage)
  const controlHasNext = await nextControls.evaluateAll(elements => elements.some(element => {
    const control = element.matches('a[href], button') ? element : element.querySelector('a[href], button')
    if (!control) return false
    const disabled = node => node.closest('[aria-disabled="true"], [disabled], .disabled, .is-disabled') !== null
    return element.getClientRects().length > 0
      && getComputedStyle(element).visibility !== 'hidden'
      && !disabled(element) && !disabled(control)
  }))
  const label = page.locator(selectors.paginationLabel).first()
  const paginationLabel = await label.count() ? (await label.innerText()).trim() : null
  const pagination = parsePaginationLabel(paginationLabel)
  const emptyPanel = page.locator(selectors.historyEmpty).first()
  const isEmpty = await emptyPanel.count() > 0 && await emptyPanel.isVisible()
  if (!rows.length && !isEmpty) throw new Error('No history rows or recognized empty-history panel found; verify src/selectors.json')
  if (isEmpty && rows.length) throw new Error('History has both checkout rows and an empty-history panel; verify src/selectors.json')
  const hasNext = !isEmpty && (pagination?.hasNext ?? controlHasNext)
  return {
    rows: rows.map(({ href, ...row }) => ({ ...row, ...parseDisplayInfo(row.displayInfoPrimary), itemUrl: catalogUrl(config.baseUrl, href) })),
    hasNext, paginationLabel, pagination
  }
}
