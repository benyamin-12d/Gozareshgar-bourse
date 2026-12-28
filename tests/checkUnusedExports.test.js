import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { EXPORT_ALLOWLIST, analyzeUnusedExports, runCli } from '../scripts/check-unused-exports.mjs';

const SCRIPT_PATH = fileURLToPath(new URL('../scripts/check-unused-exports.mjs', import.meta.url));
const tempRoots = [];

function makeFixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'bourse-unused-exports-'));
  tempRoots.push(root);
  for (const [relPath, contents] of Object.entries(files)) {
    const fullPath = join(root, relPath);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, contents);
  }
  return root;
}

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('analyzeUnusedExports', () => {
  it('detects unused declarations while counting imported and destructured exports', () => {
    const root = makeFixture({
      'src/a.js': [
        'export function used() {}',
        'export function unused() {}',
        'export async function asyncUnused() {}',
        'export class UnusedClass {}',
        'export const { alpha, beta: renamed } = getValues();',
        'export const single = 1, second = 2;',
        'export { single as aliased };',
      ].join('\n'),
      'tests/a.test.js': [
        "import { used, alpha, renamed, single, second, aliased } from '../src/a.js';",
        'void [used, alpha, renamed, single, second, aliased];',
      ].join('\n'),
    });

    const result = analyzeUnusedExports({ rootDir: root });

    expect(result.filesScanned).toBe(1);
    expect(result.exportCount).toBe(9);
    expect(result.unused.map((item) => item.location)).toEqual([
      'src/a.js:UnusedClass',
      'src/a.js:asyncUnused',
      'src/a.js:unused',
    ]);
  });

  it('tracks multi-line re-exports and checks barrel exports separately', () => {
    const root = makeFixture({
      'src/base.js': [
        'export function shared() {}',
        'export function onlyViaDeadBarrel() {}',
        'export const kept = 1;',
      ].join('\n'),
      'src/barrel.js': [
        'export {',
        '  shared as renamed,',
        '  kept,',
        '  onlyViaDeadBarrel,',
        "} from './base.js';",
      ].join('\n'),
      'tests/use.test.js': [
        'import {',
        '  renamed,',
        '  kept,',
        "} from '../src/barrel.js';",
        'void [renamed, kept];',
      ].join('\n'),
    });

    const result = analyzeUnusedExports({ rootDir: root });

    expect(result.unused.map((item) => item.location)).toEqual(['src/barrel.js:onlyViaDeadBarrel']);
  });

  it('ignores commented or stringified export text and default exports', () => {
    const root = makeFixture({
      'src/tricky.js': [
        '// export function commentedOut() {}',
        '/* export const blockCommented = 1; */',
        'const example = `export function insideTemplate() {} ${exampleValue}`;',
        "export const label = 'export function insideString() {}';",
        'export const templated = `value: ${label} ${`nested ${label}`}`;',
        'export function realExport() {}',
        'export default function defaultThing() {}',
      ].join('\n'),
      'tests/tricky.test.js': [
        "import { label, templated, realExport } from '../src/tricky.js';",
        'void [label, templated, realExport];',
      ].join('\n'),
    });

    const result = analyzeUnusedExports({ rootDir: root });

    expect(result.unused).toEqual([]);
    expect(result.exportCount).toBe(3);
  });

  it('treats namespace, dynamic import literals, and default imports correctly', () => {
    const root = makeFixture({
      'src/wild.js': 'export const a = 1;\nexport const b = 2;\n',
      'src/dyn.js': 'export const c = 3;\n',
      'src/keep.js': 'export const d = 4;\n',
      'src/defaultOnly.js': 'export default 42;\n',
      'tests/refs.test.js': [
        "import * as wild from '../src/wild.js';",
        "import defaultOnly from '../src/defaultOnly.js';",
        "import { d } from '../src/keep.js';",
        'void [wild, defaultOnly, d];',
        "const load = () => import('../src/dyn.js');",
        'void load;',
        'const ignored = (path) => import(path);',
        'void ignored;',
      ].join('\n'),
    });

    const result = analyzeUnusedExports({ rootDir: root });

    expect(result.unused).toEqual([]);
  });

  it('resolves extensionless imports and scans scripts .mjs files', () => {
    const root = makeFixture({
      'src/mod.js': 'export const fromScript = 1;\nexport const allowMe = 2;\nexport const dead = 3;\n',
      'scripts/tool.mjs': ["import { fromScript } from '../src/mod';", 'void fromScript;'].join('\n'),
    });

    const withoutAllowlist = analyzeUnusedExports({ rootDir: root });
    expect(withoutAllowlist.unused.map((item) => item.location)).toEqual([
      'src/mod.js:allowMe',
      'src/mod.js:dead',
    ]);

    const withAllowlist = analyzeUnusedExports({
      rootDir: root,
      allowlist: ['src/mod.js:allowMe'],
    });
    expect(withAllowlist.unused.map((item) => item.location)).toEqual(['src/mod.js:dead']);
    expect(Array.isArray(EXPORT_ALLOWLIST)).toBe(true);
  });
});

describe('runCli', () => {
  it('reports unused exports with exit code 1', () => {
    const root = makeFixture({
      'src/mod.js': 'export const dead = 1;\n',
    });
    const errors = [];
    const logs = [];

    const code = runCli({
      rootDir: root,
      log: (line) => logs.push(line),
      error: (line) => errors.push(line),
    });

    expect(code).toBe(1);
    expect(logs).toEqual([]);
    expect(errors).toContain('src/mod.js:dead');
  });

  it('prints a success summary and exits 0 when clean', () => {
    const root = makeFixture({
      'src/mod.js': 'export const used = 1;\n',
      'tests/mod.test.js': "import { used } from '../src/mod.js';\nvoid used;\n",
    });
    const logs = [];
    const errors = [];

    const code = runCli({
      rootDir: root,
      log: (line) => logs.push(line),
      error: (line) => errors.push(line),
    });

    expect(code).toBe(0);
    expect(errors).toEqual([]);
    expect(logs.join('\n')).toContain('Unused export check passed');
  });

  it('works as a CLI entry point in a fixture project', () => {
    const failingRoot = makeFixture({
      'src/mod.js': 'export const dead = 1;\n',
    });
    const failing = spawnSync(process.execPath, [SCRIPT_PATH], {
      cwd: failingRoot,
      encoding: 'utf8',
    });
    expect(failing.status).toBe(1);
    expect(failing.stderr).toContain('src/mod.js:dead');

    const cleanRoot = makeFixture({
      'src/mod.js': 'export const used = 1;\n',
      'tests/mod.test.js': "import { used } from '../src/mod.js';\nvoid used;\n",
    });
    const clean = spawnSync(process.execPath, [SCRIPT_PATH], {
      cwd: cleanRoot,
      encoding: 'utf8',
    });
    expect(clean.status).toBe(0);
    expect(clean.stdout).toContain('Unused export check passed');
  });
});
