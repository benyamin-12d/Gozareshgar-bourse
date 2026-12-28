import { gzipSync } from 'node:zlib';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

const JS_BUDGET_KB = 180;
const CSS_BUDGET_KB = 45;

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

let files;
try {
  files = await walk(distDir);
} catch {
  console.error('dist/ not found. Run `npm run build` first.');
  process.exit(1);
}

const rows = [];
let jsBytes = 0;
let cssBytes = 0;
for (const file of files) {
  const rel = relative(distDir, file).split(sep).join('/');
  if (rel === 'sw.js' || rel.endsWith('.map')) continue;
  const ext = rel.split('.').pop()?.toLowerCase();
  if (!['js', 'css', 'wasm', 'woff2'].includes(ext)) continue;
  const content = await readFile(file);
  const gzip = ext === 'woff2' ? content.byteLength : gzipSync(content, { level: 9 }).byteLength;
  const size = (await stat(file)).size;
  rows.push({ rel, size, gzip });
  if (ext === 'js') jsBytes += gzip;
  if (ext === 'css') cssBytes += gzip;
}

rows.sort((a, b) => b.gzip - a.gzip);
console.log('Bundle size report (gzip for JS/CSS/WASM, raw for fonts):');
for (const row of rows) {
  console.log(
    `  ${(row.gzip / 1024).toFixed(1).padStart(8)} KB  (raw ${(row.size / 1024).toFixed(1)} KB)  ${row.rel}`,
  );
}
const jsKb = jsBytes / 1024;
const cssKb = cssBytes / 1024;
console.log(`\nTotal JS gzip: ${jsKb.toFixed(1)} KB (budget ${JS_BUDGET_KB} KB)`);
console.log(`Total CSS gzip: ${cssKb.toFixed(1)} KB (budget ${CSS_BUDGET_KB} KB)`);

let failed = false;
if (jsKb > JS_BUDGET_KB) {
  console.error(`JS bundle exceeds budget by ${(jsKb - JS_BUDGET_KB).toFixed(1)} KB`);
  failed = true;
}
if (cssKb > CSS_BUDGET_KB) {
  console.error(`CSS bundle exceeds budget by ${(cssKb - CSS_BUDGET_KB).toFixed(1)} KB`);
  failed = true;
}
if (failed) process.exit(1);
