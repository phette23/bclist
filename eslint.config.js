import js from '@eslint/js'
import node from 'eslint-plugin-n'
import stylistic from '@stylistic/eslint-plugin'
import globals from 'globals'

export default [
  { ignores: ['node_modules/**', 'dist/**', '.data/**', '.notes/**'] },
  {
    files: ['**/*.js'],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.node
    },
    plugins: { n: node, '@stylistic': stylistic },
    rules: {
      ...node.configs['flat/recommended-module'].rules,
      '@stylistic/semi': ['error', 'never'],
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }]
    }
  },
  {
    // These modules pass callbacks to Playwright that run inside the browser.
    files: ['src/catalog.js', 'src/diagnostics.js'],
    languageOptions: {
      globals: { document: 'readonly', location: 'readonly', getComputedStyle: 'readonly' }
    }
  }
]
