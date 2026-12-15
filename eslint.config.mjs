// Lint rules for ZTP Pulse. Run with: npx eslint@9 .
const browser = Object.fromEntries(['window', 'document', 'location', 'history', 'fetch', 'URLSearchParams', 'FormData', 'sessionStorage', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'confirm', 'innerWidth', 'scrollX', 'scrollY', 'requestAnimationFrame', 'ResizeObserver', 'getComputedStyle', 'CSS', 'navigator', 'console', 'Intl', 'URL'].map(n => [n, 'readonly']));
const node = Object.fromEntries(['require', 'module', 'process', '__dirname', '__filename', 'global', 'console', 'Buffer', 'fetch', 'URL', 'URLSearchParams', 'AbortSignal', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'].map(n => [n, 'readonly']));
const rules = {
  'no-undef': 'error', 'no-redeclare': 'error', 'no-dupe-keys': 'error', 'no-unreachable': 'error', 'no-self-assign': 'error',
  'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }], 'no-useless-escape': 'error',
  'no-empty': ['error', { allowEmptyCatch: true }], eqeqeq: ['error', 'always', { null: 'ignore' }]
};
export default [
  { ignores: ['dist/**', 'public/vendor/**', 'node_modules/**'] },
  { files: ['public/widgets.js'], languageOptions: { ecmaVersion: 2023, sourceType: 'script', globals: { ...browser, L: 'readonly' } }, rules: { ...rules, 'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^Hub$' }] } },
  { files: ['public/help.js'], languageOptions: { ecmaVersion: 2023, sourceType: 'script', globals: browser }, rules },
  { files: ['public/app.js', 'public/kiosk.js'], languageOptions: { ecmaVersion: 2023, sourceType: 'script', globals: { ...browser, Hub: 'readonly' } }, rules },
  { files: ['*.js', 'build/*.js', 'test/*.js'], languageOptions: { ecmaVersion: 2023, sourceType: 'commonjs', globals: node }, rules }
];
