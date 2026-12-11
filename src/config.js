import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { registerSecret } from './errors.js'

const execute = promisify(execFile)

/**
 * Ensure that something is a positive integer with fallback
 * @param {any} value - value to check or convert to integer
 * @param {number} fallback - fallback integer if value is falsey
 * @param {string} name - name of the variable associated with value
 * @param {number} minimum=1 - minimum valid integer value
 * @returns {number}
 * @throws {Error} is value is not an Integer
 */
export function positiveInteger(value, fallback, name, minimum = 1) {
  // ! fallback could be non-integer, e.g. Infinity
  if (value === undefined || value === '') return fallback
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < minimum) throw new Error(`${name} must be an integer >= ${minimum}`)
  return number
}

/**
 * Load configuration hash from environment
 * @param {object} env=process.env
 * @returns {object}
 * @throws {Error} if BCLIST_SLUG is empty
 */
export async function loadConfig(env = process.env) {
  const slug = env.BCLIST_SLUG
  if (!slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new Error('Set BCLIST_SLUG to your library slug')
  const selectors = JSON.parse(await readFile(new URL('./selectors.json', import.meta.url), 'utf8'))
  return {
    slug,
    baseUrl: `https://${slug}.bibliocommons.com`,
    dataDir: resolve(env.BCLIST_DATA_DIR || 'data', slug),
    delayMs: positiveInteger(env.BCLIST_DELAY_MS, 2000, 'BCLIST_DELAY_MS', 0),
    maxPages: positiveInteger(env.BCLIST_MAX_PAGES, Infinity, 'BCLIST_MAX_PAGES'),
    headless: env.BCLIST_HEADLESS !== 'false',
    keepSession: env.BCLIST_KEEP_SESSION === 'true',
    selectors,
    env
  }
}

/**
 * Load credentials (username/pw) from environment, calling out to `op` (1Password CLI)
 * if needed, and register secrets so they are not logged during diagnostics
 * @param {object} env
 * @returns {object} { username, password }
 * @throws {Error} if unable to read data from `op`
 */
export async function credentials(env) {
  /**
   * Read username/pw value from env or 1Password cli
   * @param {string} 'username' or 'password'
   * @returns {string} secret data
   * @throws {Error} if unable to read data from `op`
   */
  async function read(name) {
    const value = env[`BCLIST_${name}`] || env[`BCLIST_${name}_REF`]
    if (!value) throw new Error(`Set BCLIST_${name} or BCLIST_${name}_REF`)
    if (!value.startsWith('op://')) {
      registerSecret(value)
      return value
    }
    try {
      // TODO catch op auth error and `eval $(op signin)` before trying again
      const { stdout } = await execute('op', ['read', value], { maxBuffer: 64 * 1024 })
      const secret = stdout.replace(/\r?\n$/, '')
      registerSecret(secret)
      return secret
    } catch {
      throw new Error(`Unable to read ${name.toLowerCase()} with op; check installation and sign-in`)
    }
  }
  return { username: await read('USERNAME'), password: await read('PASSWORD') }
}
