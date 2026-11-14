import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { registerSecret } from './errors.js'

const execute = promisify(execFile)

export function positiveInteger(value, fallback, name, minimum = 1) {
  if (value === undefined || value === '') return fallback
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < minimum) throw new Error(`${name} must be an integer >= ${minimum}`)
  return number
}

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
    selectors,
    env
  }
}

export async function credentials(env) {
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
