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
    files: ['src/domain/**/*.js', 'src/utils/**/*.js', 'src/conditions/registry.js'],
    languageOptions: {
      globals: { ...globals.es2024 },
    },
    rules: {
      'no-restricted-imports': ['error', noRestrictedForDomain],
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
    },
  },
  {
    files: ['src/ui/**/*.js'],
    languageOptions: {
      globals: { ...globals.es2024 },
    },
    rules: {
      'no-restricted-imports': ['error', noRestrictedForUi],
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
    files: ['tests/**/*.js'],
    languageOptions: {
      globals: { ...globals.node, ...globals.vitest },
    },
  },
];
