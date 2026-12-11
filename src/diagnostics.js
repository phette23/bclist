import { join } from 'node:path'
import { saveJson } from './store.js'

/**
 * Save sanitized DOM structure and selector match counts to diagnostics.json
 * @param {object} page - Playwright page
 * @param {object} config
 * @returns {Promise<string>} path to the saved diagnostics file
 */
export async function captureDiagnostics(page, config) {
  const snapshot = await page.evaluate(selectors => {
    const describe = element => ({
      tag: element.tagName.toLowerCase(),
      id: element.id || undefined,
      class: element.getAttribute('class') || undefined,
      role: element.getAttribute('role') || undefined,
      type: element.getAttribute('type') || undefined,
      name: element.getAttribute('name') || undefined,
      dataKey: element.getAttribute('data-key') || undefined
    })
    const visible = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden'
    const matches = Object.fromEntries(Object.entries(selectors).map(([name, selector]) => {
      try {
        const elements = [...document.querySelectorAll(selector)]
        return [name, { selector, total: elements.length, visible: elements.filter(visible).length }]
      } catch { return [name, { selector, invalid: true }] }
    }))
    const itemLinks = [...document.querySelectorAll('a[href]')]
      .filter(element => /\/v2\/record\//.test(element.getAttribute('href')))
      .slice(0, 5)
      .map(element => {
        const ancestors = []
        for (let parent = element.parentElement; parent && ancestors.length < 8; parent = parent.parentElement) ancestors.push(describe(parent))
        return { element: describe(element), ancestors }
      })
    return {
      location: `${location.origin}${location.pathname}`,
      matches,
      itemLinks,
      // Structure only: no input values, text, cookies, scripts, or query strings.
      elements: [...document.querySelectorAll('body *')]
        .filter(element => !['SCRIPT', 'STYLE', 'SVG', 'PATH'].includes(element.tagName))
        .slice(0, 10000).map(describe)
    }
  }, config.selectors)
  const path = join(config.dataDir, 'diagnostics.json')
  await saveJson(path, snapshot)
  return path
}
