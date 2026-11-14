import js from '@eslint/js'
import jsdoc from 'eslint-plugin-jsdoc'
import node from 'eslint-plugin-n'
import stylistic from '@stylistic/eslint-plugin'
import globals from 'globals'

export default [
  { ignores: ['node_modules/**', 'dist/**', 'data/**', '.notes/**'] },
  {
    files: ['**/*.js'],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.node
    },
    plugins: { n: node, '@stylistic': stylistic, jsdoc: jsdoc },
    rules: {
      ...node.configs['flat/recommended-module'].rules,
      '@stylistic/semi': ['error', 'never'],
      'no-unused-vars': ['error', { args: 'all', caughtErrors: 'all', argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_', reportUsedIgnorePattern: true }],
      'eqeqeq': ['error', 'always'],
      'curly': ['error', 'multi-line'],
      'jsdoc/require-jsdoc': ['warn', {
        require: {
          FunctionDeclaration: true,
          MethodDefinition: true,
        },
      }],
      'no-var': 'error',
      'prefer-const': 'error',
      'no-shadow': 'error',
      'no-implicit-coercion': 'error',
      'no-return-assign': ['error', 'always'],
      'no-throw-literal': 'error',
      'no-promise-executor-return': 'error',
      'no-async-promise-executor': 'error',
      'no-unmodified-loop-condition': 'error',
      'no-unreachable-loop': 'error',
      'no-template-curly-in-string': 'error',
      'no-object-constructor': 'error',
      "n/no-unpublished-import": 'off',
      'prefer-object-has-own': 'error',
      'semi': ['warn', 'never'],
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
