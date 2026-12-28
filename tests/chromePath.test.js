import { describe, expect, it } from 'vitest';
import { CHROME_NOT_FOUND_ERROR, chromeCandidates, resolveChromePath } from '../scripts/chrome-path.mjs';

describe('chromeCandidates', () => {
  it('windows: uses PROGRAMFILES, PROGRAMFILES(X86) and LOCALAPPDATA roots', () => {
    const env = {
      PROGRAMFILES: 'C:/PF',
      'PROGRAMFILES(X86)': 'C:/PF86',
      LOCALAPPDATA: 'C:/Local',
    };
    const candidates = chromeCandidates({ platform: 'win32', env });
    expect(candidates).toHaveLength(3);
    for (const candidate of candidates) {
      expect(candidate).toMatch(/Google[\\/]Chrome[\\/]Application[\\/]chrome\.exe$/);
    }
  });

  it('windows: skips missing env roots', () => {
    const candidates = chromeCandidates({ platform: 'win32', env: { PROGRAMFILES: 'C:/PF' } });
    expect(candidates).toHaveLength(1);
  });

  it('macOS: returns Chrome and Chromium app paths', () => {
    expect(chromeCandidates({ platform: 'darwin', env: {} })).toEqual([
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ]);
  });

  it('linux: returns common system binaries', () => {
    const candidates = chromeCandidates({ platform: 'linux', env: {} });
    expect(candidates).toContain('/usr/bin/google-chrome');
    expect(candidates).toContain('/usr/bin/chromium');
    expect(candidates).toContain('/snap/bin/chromium');
  });
});

describe('resolveChromePath', () => {
  it('prefers CHROME_PATH when set', () => {
    const path = resolveChromePath({
      platform: 'win32',
      env: { CHROME_PATH: 'D:/custom/chrome.exe', PROGRAMFILES: 'C:/PF' },
      exists: () => false,
    });
    expect(path).toBe('D:/custom/chrome.exe');
  });

  it('returns the first existing candidate', () => {
    const path = resolveChromePath({
      platform: 'linux',
      env: {},
      exists: (candidate) => candidate === '/usr/bin/chromium',
    });
    expect(path).toBe('/usr/bin/chromium');
  });

  it('returns null when nothing exists', () => {
    expect(resolveChromePath({ platform: 'linux', env: {}, exists: () => false })).toBeNull();
  });

  it('exposes clear Chrome-not-found guidance', () => {
    expect(CHROME_NOT_FOUND_ERROR).toBe(
      'Chrome not found. Install Google Chrome or set CHROME_PATH to the browser executable.',
    );
  });
});
