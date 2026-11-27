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
    // A CLI and its build scripts write to the terminal by design.
    files: ['src/main.ts', 'src/cli/**/*.ts', 'scripts/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    ignores: ['dist/', 'node_modules/', '.tmp/', 'packs/catalog.generated.ts'],
  },
]
