const secrets = new Set()

/**
 * Track secrets
 * @param {string} value
 * @returns {void}
 */
export function registerSecret(value) {
  if (value) secrets.add(value)
}

/**
 * Print a formatted error message
 * @param {Error} error
 * @param {string} stage
 * @returns {string} - with secrets censored
 */
export function formatError(error, stage) {
  let message = String(error?.message || error).split('\nCall log:')[0]
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) message = message.split(secret).join('[redacted]')
  // Keep browser launch logs and form-value call logs out of terminal output.
  message = message.split('\nBrowser logs:')[0].trim()
  return `Run failed during ${stage}: ${message}`
}
