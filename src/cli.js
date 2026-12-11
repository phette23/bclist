import { loadConfig } from './config.js'
import { openStore } from './store.js'
import { clearSession, historyUrl, openCatalog } from './catalog.js'
import { formatError, registerSecret } from './errors.js'
import { captureDiagnostics } from './diagnostics.js'
import { crawlHistory } from './crawl.js'

let stage = 'configuration'
for (const name of ['BCLIST_USERNAME', 'BCLIST_PASSWORD']) registerSecret(process.env[name])

/**
 * Run the CLI
 * @returns {void}
 */
async function main() {
  const command = process.argv[2] || 'crawl'
  if (!['crawl', 'login', 'inspect'].includes(command)) throw new Error('Usage: pnpm start [crawl|login|inspect]')

  const config = await loadConfig()

  if (command === 'inspect') config.headless = false
  stage = 'opening data files'
  const store = await openStore(config)
  stage = 'launching Chromium'
  const catalog = await openCatalog(config)

  try {
    if (command === 'inspect') {
      await catalog.navigate(historyUrl(config, 1))
      console.log('Use Playwright Inspector to sign in and inspect history selectors. Resume when finished to save the session.')
      await catalog.page.pause()
      await catalog.saveSession()
      return
    }
    stage = 'authentication'
    await catalog.authenticate(value => { stage = value }, { save: command !== 'crawl' || config.keepSession })
    if (command === 'login') {
      console.log('Authenticated session saved')
      return
    }
    await crawlHistory(catalog, config, store, { setStage: value => { stage = value } })
    console.log(`Saved JSON to ${config.dataDir}/history.json`)
  } catch (error) {
    try {
      const path = await captureDiagnostics(catalog.page, config)
      console.error(`Page structure and selector diagnostics saved to ${path}`)
    } catch {
      console.error('Could not capture page diagnostics')
    }
    throw error
  } finally {
    try {
      await catalog.browser.close()
    } finally {
      if (command === 'crawl' && !config.keepSession) await clearSession(config.dataDir)
    }
  }
}

main().catch(error => {
  console.error(formatError(error, stage))
  console.error('Completed writes were retained.')
  process.exitCode = 1
})
