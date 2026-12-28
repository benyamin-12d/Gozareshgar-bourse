import { describe, expect, it } from 'vitest';
import { ESLint } from 'eslint';

async function lintVirtual(relativeFile, code) {
  const eslint = new ESLint({ cwd: process.cwd() });
  const [result] = await eslint.lintText(code, { filePath: relativeFile });
  return result.messages.map((message) => ({ ruleId: message.ruleId, message: message.message }));
}

describe('architecture lint boundaries', () => {
  it('rejects DOM/network imports from domain modules', async () => {
    const messages = await lintVirtual(
      'src/domain/violation.js',
      "import { api } from '../api.js';\nexport const x = api;\n",
    );
    expect(messages.some((message) => message.ruleId === 'no-restricted-imports')).toBe(true);
  });

  it('rejects ui importing api.js', async () => {
    const messages = await lintVirtual(
      'src/ui/violation.js',
      "import { api } from '../api.js';\nexport const x = api;\n",
    );
    expect(messages.some((message) => message.ruleId === 'no-restricted-imports')).toBe(true);
  });

  it('rejects direct fetch outside api.js', async () => {
    const messages = await lintVirtual(
      'src/app/violation.js',
      'export async function load() {\n  return fetch("https://example.test");\n}\n',
    );
    expect(messages.some((message) => message.ruleId === 'no-restricted-syntax')).toBe(true);
  });

  it('rejects localStorage usage in src', async () => {
    const messages = await lintVirtual(
      'src/app/violation.js',
      'export function save(value) {\n  localStorage.setItem("x", value);\n}\n',
    );
    expect(messages.some((message) => message.ruleId === 'no-restricted-globals')).toBe(true);
  });

  it('rejects services importing db/ui/app directly', async () => {
    const messages = await lintVirtual(
      'src/app/services/violation.js',
      "import { renderDailyView } from '../../ui/dailyView.js';\nexport const x = renderDailyView;\n",
    );
    expect(messages.some((message) => message.ruleId === 'no-restricted-imports')).toBe(true);
  });

  it('allows fetch in api.js', async () => {
    const messages = await lintVirtual(
      'src/api.js',
      'export async function probe() {\n  return fetch("https://example.test");\n}\n',
    );
    expect(messages.some((message) => message.ruleId === 'no-restricted-syntax')).toBe(false);
  });

  it('rejects blocked browser globals in pure and UI layers', async () => {
    const probes = [
      ['src/domain/probe.js', 'export const x = document.body;\n'],
      ['src/domain/probe.js', 'export const x = typeof window;\n'],
      ['src/utils/probe.js', 'export const x = window;\n'],
      ['src/conditions/probe.js', 'export const x = navigator.userAgent;\n'],
      ['src/ui/probe.js', 'export const x = document.body;\n'],
    ];
    for (const [filePath, code] of probes) {
      const messages = await lintVirtual(filePath, code);
      const restricted = messages.find((message) => message.ruleId === 'no-restricted-globals');
      expect(restricted, `${filePath} should reject blocked global`).toBeTruthy();
      expect(restricted.message).toMatch(
        /must not access browser\/platform globals|stay string-template pure/,
      );
    }
  });

  it('allows fetch and navigator in api.js', async () => {
    const messages = await lintVirtual(
      'src/api.js',
      'export function probe() {\n  return [fetch, navigator.onLine];\n}\n',
    );
    expect(messages.some((message) => message.ruleId === 'no-restricted-globals')).toBe(false);
  });

  it('rejects direct state mutations in app modules but allows store drafts', async () => {
    const violation = await lintVirtual(
      'src/app/services/probe.js',
      'export function update(state) {\n  state.value = 1;\n  state.nested.count += 1;\n  state.map.set("a", 1);\n}\n',
    );
    const direct = violation.filter((message) => message.ruleId === 'local/no-direct-state-mutation');
    expect(direct).toHaveLength(3);
    expect(direct[0].message).toContain('store.setState() or store.mutate');

    const allowedInStore = await lintVirtual(
      'src/app/store.js',
      'export function update(state) {\n  state.value = 1;\n}\n',
    );
    expect(allowedInStore.some((message) => message.ruleId === 'local/no-direct-state-mutation')).toBe(false);

    const allowedInDraft = await lintVirtual(
      'src/app/services/probe.js',
      'export function update(store) {\n  store.mutate((draft) => {\n    draft.value = 1;\n    draft.nested.count += 1;\n    draft.map.set("a", 1);\n  });\n}\n',
    );
    expect(allowedInDraft.some((message) => message.ruleId === 'local/no-direct-state-mutation')).toBe(false);
  });
});
