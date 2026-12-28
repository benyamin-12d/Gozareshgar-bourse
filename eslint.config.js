import js from '@eslint/js';
import globals from 'globals';
import localPlugin from './tools/eslint-plugin-local.mjs';

const ASYNC_FUNCTIONS = [
  'refreshMarket',
  'checkMarketStatusLight',
  'ensureDailySession',
  'ensureTradingDates',
  'fetchMissingClosingStocks',
  'startQueueBackfill',
  'kickCatalogJob',
  'kickWatchlistJob',
  'kickSectorJob',
  'kickVolumeJob',
  'runCatalogJob',
  'runWatchlistJob',
  'runVolumeJob',
  'saveStockForm',
  'confirmDelete',
  'handleSettingChange',
  'toggleRule',
  'runDiagnostics',
  'loadLocalState',
];

const browserAndWorker = {
  ...globals.browser,
  ...globals.worker,
  ...globals.es2024,
  __APP_VERSION__: 'readonly',
};

const nodeFiles = ['scripts/**/*.mjs', 'tests/**/*.js', 'tests/**/*.mjs', 'tools/**/*.mjs', '*.config.js'];

const BLOCKED_PLATFORM_GLOBALS = [
  'window',
  'document',
  'navigator',
  'location',
  'history',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'caches',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'HTMLElement',
  'Element',
  'Node',
  'Event',
  'CustomEvent',
  'Worker',
  'BroadcastChannel',
  'XMLHttpRequest',
  'WebSocket',
  'FileReader',
  'Blob',
  'URL',
  'URLSearchParams',
  'fetch',
  'setTimeout',
  'setInterval',
  'clearTimeout',
  'clearInterval',
  'performance',
  'serviceWorker',
];

function restrictedGlobals(message) {
  return [
    'error',
    ...BLOCKED_PLATFORM_GLOBALS.map((name) => ({
      name,
      message:
        name === 'localStorage'
          ? 'Do not store app data in localStorage (spec §2).'
          : name === 'sessionStorage'
            ? 'Do not store app data in sessionStorage (spec §2).'
            : message,
    })),
  ];
}

const PURE_GLOBALS_MESSAGE =
  'Pure modules (domain/utils/conditions) must not access browser/platform globals; pass values via parameters.';
const UI_GLOBALS_MESSAGE =
  'UI modules must stay string-template pure; DOM/platform access belongs in src/app/.';

const noRestrictedForDomain = {
  patterns: [
    {
      group: ['**/ui/**', '**/app/**', '**/app.js', '**/db/**', '**/api.js', '**/main.js'],
      message:
        'Pure modules (domain/conditions-registry/utils) must not import UI, app, db or network modules.',
    },
  ],
};

const noRestrictedForUi = {
  patterns: [
    {
      group: ['**/api.js', '**/db/**', '**/app/**', '**/app.js', '**/workers/**'],
      message: 'UI modules must not import network, database, worker or app modules.',
    },
  ],
};

export default [
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'coverage/**',
      'test-results/**',
      'playwright-report/**',
      '.kilo/**',
    ],
  },
  js.configs.recommended,
  {
    plugins: { local: localPlugin },
  },
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: browserAndWorker,
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none', varsIgnorePattern: '^_' }],
      'no-console': ['error', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'prefer-const': 'error',
      'no-implicit-globals': 'error',
      'no-shadow': ['error', { builtinGlobals: false }],
      'no-var': 'error',
      'no-useless-escape': 'error',
    },
  },
  {
    files: nodeFiles,
    languageOptions: {
      globals: { ...globals.node, ...globals.es2024 },
    },
    rules: {
      'no-console': 'off',
    },
  },
  {
    files: ['src/**/*.js'],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'localStorage', message: 'Do not store app data in localStorage (spec §2).' },
        { name: 'sessionStorage', message: 'Do not store app data in sessionStorage (spec §2).' },
      ],
    },
  },
  {
    files: ['src/domain/**/*.js', 'src/utils/**/*.js', 'src/conditions/**/*.js'],
    languageOptions: {
      globals: { ...globals.es2024 },
    },
    rules: {
      'no-restricted-imports': ['error', noRestrictedForDomain],
      'no-restricted-globals': restrictedGlobals(PURE_GLOBALS_MESSAGE),
      'no-undef': ['error', { typeof: false }],
    },
  },
  {
    files: ['src/conditions/engine.js'],
    languageOptions: {
      globals: { ...globals.es2024 },
    },
    rules: {
      'no-restricted-imports': ['error', noRestrictedForDomain],
      'no-restricted-globals': restrictedGlobals(PURE_GLOBALS_MESSAGE),
    },
  },
  {
    files: ['src/ui/**/*.js'],
    languageOptions: {
      globals: { ...globals.es2024 },
    },
    rules: {
      'no-restricted-imports': ['error', noRestrictedForUi],
      'no-restricted-globals': restrictedGlobals(UI_GLOBALS_MESSAGE),
      'no-undef': 'error',
    },
  },
  {
    files: ['src/**/*.js'],
    rules: {
      'local/no-floating-promises': ['error', { names: ASYNC_FUNCTIONS }],
    },
  },
  {
    files: ['src/**/*.js'],
    ignores: ['src/api.js'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.name='fetch']",
          message: 'Only src/api.js may call fetch for TSETMC (architecture rule §2).',
        },
      ],
    },
  },
  {
    files: ['src/app/services/**/*.js'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/app.js', '**/main.js', '**/ui/**', '**/db/**'],
              message: 'Services must not import app/main/ui/db directly; use injected deps.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/app/**/*.js', 'src/app.js'],
    ignores: ['src/app/store.js', 'src/app/initialState.js'],
    rules: {
      'local/no-direct-state-mutation': 'error',
    },
  },
  {
    files: ['tests/**/*.js'],
    languageOptions: {
      globals: { ...globals.node, ...globals.vitest },
    },
  },
];
