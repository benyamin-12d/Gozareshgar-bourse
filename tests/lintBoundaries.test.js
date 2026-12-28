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
});
