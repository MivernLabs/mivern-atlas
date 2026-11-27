import stylistic from '@stylistic/eslint-plugin'
import dashbrains from '@dashbrains/eslint-config'

export default [
  ...dashbrains,
  {
    // Atlas has no React code, so pin a version instead of detecting one.
    settings: { react: { version: '19.0' } },
    rules: {
      // Bun provides its own modules, such as bun:test and bun:ffi.
      'import-x/no-unresolved': ['error', { ignore: ['^bun:'] }],
    },
  },
  {
    // Temporary copy of the blank-line rule from DashBrains/eslint-config#15.
    // Remove it once that config ships the rule.
    plugins: { '@stylistic': stylistic },
    rules: {
      '@stylistic/padding-line-between-statements': [
        'error',
        { blankLine: 'always', prev: '*', next: 'return' },
        { blankLine: 'always', prev: '*', next: 'if' },
        { blankLine: 'always', prev: 'if', next: '*' },
        { blankLine: 'any', prev: 'if', next: 'if' },
        {
          blankLine: 'always',
          prev: '*',
          next: [
            'multiline-block-like',
            'multiline-expression',
            'multiline-const',
            'multiline-let',
          ],
        },
        {
          blankLine: 'always',
          prev: [
            'multiline-block-like',
            'multiline-expression',
            'multiline-const',
            'multiline-let',
          ],
          next: '*',
        },
      ],
    },
  },
  {
    // A CLI and its build scripts write to the terminal by design.
    files: ['src/main.ts', 'src/cli/**/*.ts', 'scripts/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    ignores: ['dist/', 'node_modules/', '.tmp/', 'packs/catalog.generated.ts'],
  },
]
