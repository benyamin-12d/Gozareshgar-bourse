import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import {
  buildPrecacheEntries,
  buildPrecacheUrls,
  computeServiceWorkerVersion,
  generateServiceWorkerSource,
} from './sw-template.mjs';

const distDir = join(process.cwd(), 'dist');

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full)));
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

const allFiles = await walk(distDir);
const relativeFiles = allFiles.map((file) => relative(distDir, file).split(sep).join('/'));
const precacheEntries = buildPrecacheEntries(relativeFiles);
const filesWithContent = await Promise.all(
  precacheEntries.map(async (path) => ({
    path,
    content: await readFile(join(distDir, path)),
  })),
);
const version = computeServiceWorkerVersion(filesWithContent);
const precacheUrls = buildPrecacheUrls(relativeFiles);
const sw = generateServiceWorkerSource({ version, precacheUrls });

await writeFile(join(distDir, 'sw.js'), sw, 'utf8');
console.log(`generated dist/sw.js (${version}) with ${precacheUrls.length} precache entries`);
