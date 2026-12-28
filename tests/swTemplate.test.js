import { describe, expect, it } from 'vitest';
import {
  buildPrecacheUrls,
  classifyRequest,
  computeServiceWorkerVersion,
  generateServiceWorkerSource,
} from '../scripts/sw-template.mjs';

describe('service worker template policy', () => {
  it('changes version when file content changes but size stays the same', () => {
    const versionA = computeServiceWorkerVersion([
      { path: 'index.html', content: '<html>aaaa</html>' },
      { path: 'assets/app.js', content: 'console.log(1);' },
    ]);
    const versionB = computeServiceWorkerVersion([
      { path: 'index.html', content: '<html>bbbb</html>' },
      { path: 'assets/app.js', content: 'console.log(1);' },
    ]);
    expect(versionA).not.toBe(versionB);
    expect(versionA).toHaveLength(12);
  });

  it('produces a stable sorted precache list excluding sw.js and maps', () => {
    const files = ['assets/b.js', 'sw.js', 'assets/a.css', 'assets/a.js.map', 'index.html', 'licenses/x.txt'];
    expect(buildPrecacheUrls(files)).toEqual(['./', './assets/a.css', './assets/b.js', './licenses/x.txt']);
    expect(buildPrecacheUrls([...files].reverse())).toEqual(buildPrecacheUrls(files));
  });

  it('classifies precached assets, navigations, API paths and other origins', () => {
    const options = {
      origin: 'https://app.test',
      baseUrl: 'https://app.test/app/',
      precacheUrls: ['./', './index.html', './assets/app.js', './icons/icon.png'],
    };
    expect(classifyRequest({ ...options, url: 'https://app.test/app/assets/app.js', mode: 'cors' })).toBe(
      'precache',
    );
    expect(classifyRequest({ ...options, url: 'https://app.test/app/', mode: 'navigate' })).toBe(
      'navigation',
    );
    expect(classifyRequest({ ...options, url: 'https://app.test/app/index.html' })).toBe('precache');
    expect(classifyRequest({ ...options, url: 'https://app.test/app/api/market' })).toBe('network-only');
    expect(classifyRequest({ ...options, url: 'https://app.test/app/proxy?x=1' })).toBe('network-only');
    expect(classifyRequest({ ...options, url: 'https://app.test/app/assets/app.js?v=2' })).toBe(
      'network-only',
    );
    expect(classifyRequest({ ...options, url: 'https://cdn.tsetmc.com/api/x' })).toBe('ignore');
    expect(classifyRequest({ ...options, url: 'https://app.test/app/api', method: 'POST' })).toBe('ignore');
  });

  it('generates a worker without unconditional skipWaiting and without ignoreSearch caching', () => {
    const source = generateServiceWorkerSource({
      version: 'abc123',
      precacheUrls: ['./', './assets/app.js'],
    });
    expect(source).toContain("const CACHE_NAME = 'bourse-pwa-abc123'");
    const installBlock = source.slice(
      source.indexOf("addEventListener('install'"),
      source.indexOf("addEventListener('activate'"),
    );
    expect(installBlock).not.toContain('skipWaiting');
    expect(source).toContain("if (event.data && event.data.type === 'SKIP_WAITING')");
    expect(source).not.toContain('ignoreSearch');
    expect(source).toContain('network-only');
  });
});
