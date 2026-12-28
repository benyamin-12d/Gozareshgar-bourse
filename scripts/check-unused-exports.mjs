import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Unused named-export check for the Bourse PWA.
 *
 * This script intentionally uses only Node built-ins and a small regex-based
 * scanner instead of a full JavaScript parser. Heuristic limitations:
 * - Comments and string/template literal contents are masked before scanning,
 *   and template `${...}` expressions are kept as code, but regex literals are
 *   not tokenized (a regex containing quotes/braces could confuse masking).
 * - Default exports are ignored: `export default ...` is never reported and is
 *   never counted as a named reference.
 * - Destructured `export const { a, b: c } = ...` / `export const [a, b] = ...`
 *   bindings are extracted heuristically; computed keys are skipped.
 * - `import * as ns`, `export * from`, and dynamic `import('./x.js')` string
 *   literals mark the target module as fully referenced (all exports used) to
 *   avoid false positives. Dynamic imports built from expressions are ignored.
 * - Side-effect-only imports (`import './x.js'`) do not mark named exports as
 *   referenced.
 * - Bare, `node:`, and external specifiers are ignored; only relative
 *   specifiers (`.`/`..`) resolved from the importing file are followed.
 * - Re-exports mark the original names referenced in the target module, and
 *   the exported names in the current module are checked independently.
 */

/**
 * Allowlist for intentional exports that are not imported anywhere.
 * Entries may be fully qualified (`'src/path.js:exportName'`) or a bare export
 * name (`'exportName'`). Prefer fully qualified entries. Tests are scanned, so
 * test-only helpers such as `setFormatIntlFactoryForTests` count as referenced
 * through their test imports and do not need an entry unless they are not
 * imported by any scanned file.
 */
export const EXPORT_ALLOWLIST = [];

const SCANNED_SRC_EXTENSIONS = new Set(['.js']);
const SCANNED_REFERENCE_EXTENSIONS = new Set(['.js', '.mjs']);
const IDENTIFIER_RE = /^[A-Za-z_$][\w$]*$/;

function blankRange(chars, start, end) {
  for (let i = start; i < end; i++) {
    if (chars[i] !== '\n' && chars[i] !== '\r') chars[i] = ' ';
  }
}

/**
 * Replaces comments and string/template literal contents with spaces while
 * preserving source length so regex match indices stay aligned. Template
 * `${...}` expressions remain visible as code and keep balanced braces.
 */
export function maskCommentsAndStrings(source) {
  const chars = source.split('');
  const length = source.length;
  const templateStack = [];
  let mode = 'code';
  let i = 0;

  while (i < length) {
    const ch = source[i];
    if (mode === 'code') {
      if (ch === '/' && source[i + 1] === '/') {
        let end = i;
        while (end < length && source[end] !== '\n' && source[end] !== '\r') end++;
        blankRange(chars, i, end);
        i = end;
        continue;
      }
      if (ch === '/' && source[i + 1] === '*') {
        let end = i + 2;
        while (end < length && !(source[end] === '*' && source[end + 1] === '/')) end++;
        end = Math.min(length, end + 2);
        blankRange(chars, i, end);
        i = end;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        blankRange(chars, i, i + 1);
        mode = ch === "'" ? 'single' : ch === '"' ? 'double' : 'template';
        i++;
        continue;
      }
      if (ch === '{') {
        if (templateStack.length > 0) templateStack[templateStack.length - 1]++;
        i++;
        continue;
      }
      if (ch === '}') {
        if (templateStack.length > 0) {
          const depth = templateStack[templateStack.length - 1];
          if (depth === 0) {
            templateStack.pop();
            mode = 'template';
            i++;
            continue;
          }
          templateStack[templateStack.length - 1] = depth - 1;
        }
        i++;
        continue;
      }
      i++;
      continue;
    }

    if (mode === 'single' || mode === 'double') {
      const quote = mode === 'single' ? "'" : '"';
      if (ch === '\\') {
        blankRange(chars, i, Math.min(length, i + 2));
        i += 2;
        continue;
      }
      if (ch === quote) {
        blankRange(chars, i, i + 1);
        mode = 'code';
        i++;
        continue;
      }
      blankRange(chars, i, i + 1);
      i++;
      continue;
    }

    if (mode === 'template') {
      if (ch === '\\') {
        blankRange(chars, i, Math.min(length, i + 2));
        i += 2;
        continue;
      }
      if (ch === '`') {
        blankRange(chars, i, i + 1);
        mode = 'code';
        i++;
        continue;
      }
      if (ch === '$' && source[i + 1] === '{') {
        templateStack.push(0);
        mode = 'code';
        i += 2;
        continue;
      }
      blankRange(chars, i, i + 1);
      i++;
      continue;
    }
  }

  return chars.join('');
}

/**
 * Replaces comments with spaces while preserving string/template literals so
 * module specifiers can be read. Indices align with `maskCommentsAndStrings`.
 */
function stripCommentsOnly(source) {
  const chars = source.split('');
  const length = source.length;
  const templateStack = [];
  let mode = 'code';
  let i = 0;

  while (i < length) {
    const ch = source[i];
    if (mode === 'code') {
      if (ch === '/' && source[i + 1] === '/') {
        let end = i;
        while (end < length && source[end] !== '\n' && source[end] !== '\r') end++;
        blankRange(chars, i, end);
        i = end;
        continue;
      }
      if (ch === '/' && source[i + 1] === '*') {
        let end = i + 2;
        while (end < length && !(source[end] === '*' && source[end + 1] === '/')) end++;
        end = Math.min(length, end + 2);
        blankRange(chars, i, end);
        i = end;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        mode = ch === "'" ? 'single' : ch === '"' ? 'double' : 'template';
        i++;
        continue;
      }
      if (ch === '{') {
        if (templateStack.length > 0) templateStack[templateStack.length - 1]++;
        i++;
        continue;
      }
      if (ch === '}') {
        if (templateStack.length > 0) {
          const depth = templateStack[templateStack.length - 1];
          if (depth === 0) {
            templateStack.pop();
            mode = 'template';
            i++;
            continue;
          }
          templateStack[templateStack.length - 1] = depth - 1;
        }
        i++;
        continue;
      }
      i++;
      continue;
    }

    if (mode === 'single' || mode === 'double') {
      const quote = mode === 'single' ? "'" : '"';
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) {
        mode = 'code';
        i++;
        continue;
      }
      i++;
      continue;
    }

    if (mode === 'template') {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '`') {
        mode = 'code';
        i++;
        continue;
      }
      if (ch === '$' && source[i + 1] === '{') {
        templateStack.push(0);
        mode = 'code';
        i += 2;
        continue;
      }
      i++;
      continue;
    }
  }

  return chars.join('');
}

function skipWhitespace(text, index) {
  let i = index;
  while (i < text.length && /\s/.test(text[i])) i++;
  return i;
}

function isStatementStart(text, index) {
  let i = index - 1;
  while (i >= 0 && (text[i] === ' ' || text[i] === '\t')) i--;
  if (i < 0) return true;
  const ch = text[i];
  return ch === '\n' || ch === '\r' || ch === ';' || ch === '}';
}

function splitTopLevel(text, separator = ',') {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    else if (depth === 0 && ch === separator) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function findTopLevelChar(text, target) {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    else if (depth === 0 && ch === target) return i;
  }
  return -1;
}

function findMatchingBrace(text, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseBindingPattern(raw) {
  const names = [];
  let text = raw.trim();
  if (!text) return names;

  const eq = findTopLevelChar(text, '=');
  if (eq !== -1) text = text.slice(0, eq).trim();
  if (!text) return names;

  if (text.startsWith('...')) {
    const match = /^[A-Za-z_$][\w$]*/.exec(text.slice(3).trim());
    if (match) names.push(match[0]);
    return names;
  }

  if (text.startsWith('{') && text.endsWith('}')) {
    const inner = text.slice(1, -1);
    for (const part of splitTopLevel(inner, ',')) {
      const item = part.trim();
      if (!item) continue;
      if (item.startsWith('...')) {
        names.push(...parseBindingPattern(item));
        continue;
      }
      const colon = findTopLevelChar(item, ':');
      if (colon !== -1) {
        names.push(...parseBindingPattern(item.slice(colon + 1)));
      } else {
        const match = /^[A-Za-z_$][\w$]*/.exec(item);
        if (match) names.push(match[0]);
      }
    }
    return names;
  }

  if (text.startsWith('[') && text.endsWith(']')) {
    for (const part of splitTopLevel(text.slice(1, -1), ',')) {
      const item = part.trim();
      if (item) names.push(...parseBindingPattern(item));
    }
    return names;
  }

  const match = /^[A-Za-z_$][\w$]*/.exec(text);
  if (match) names.push(match[0]);
  return names;
}

function findDeclarationEnd(text, from) {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth !== 0) continue;
    if (ch === ';') return i;
    if (ch === '\n' || ch === '\r') {
      const before = text.slice(from, i).trimEnd();
      const last = before[before.length - 1];
      if (last && '=,([{+-*/?:&|.'.includes(last)) continue;
      let nextIndex = i + 1;
      while (
        nextIndex < text.length &&
        (text[nextIndex] === ' ' ||
          text[nextIndex] === '\t' ||
          text[nextIndex] === '\r' ||
          text[nextIndex] === '\n')
      ) {
        nextIndex++;
      }
      const next = text[nextIndex];
      if (next && ',.?:=+-*/&|('.includes(next)) continue;
      return i;
    }
  }
  return text.length;
}

function parseVariableDeclarationNames(masked, start) {
  const end = findDeclarationEnd(masked, start);
  const body = masked.slice(start, end);
  const names = [];
  for (const part of splitTopLevel(body, ',')) {
    const chunk = part.trim();
    if (!chunk) continue;
    const eq = findTopLevelChar(chunk, '=');
    const left = (eq === -1 ? chunk : chunk.slice(0, eq)).trim();
    if (left) names.push(...parseBindingPattern(left));
  }
  return names;
}

function parseExportSpecifierItem(item) {
  const asMatch = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(item);
  if (asMatch) return { local: asMatch[1], exported: asMatch[2] };
  if (IDENTIFIER_RE.test(item)) return { local: item, exported: item };
  return null;
}

function parseImportSpecifierItem(item) {
  const asMatch = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(item);
  if (asMatch) return asMatch[1];
  if (IDENTIFIER_RE.test(item)) return item;
  return null;
}

function scanExports(masked, noComments, exportsSet, references) {
  const keywordRe = /\bexport\b/g;
  let match;
  while ((match = keywordRe.exec(masked))) {
    const start = match.index;
    if (!isStatementStart(masked, start)) continue;

    const afterKeyword = skipWhitespace(masked, start + 'export'.length);
    const rest = masked.slice(afterKeyword);

    if (/^default\b/.test(rest)) continue;

    const functionMatch = /^(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/.exec(rest);
    if (functionMatch) {
      exportsSet.add(functionMatch[1]);
      continue;
    }

    const classMatch = /^class\s+([A-Za-z_$][\w$]*)/.exec(rest);
    if (classMatch) {
      exportsSet.add(classMatch[1]);
      continue;
    }

    const variableMatch = /^(?:const|let|var)\b/.exec(rest);
    if (variableMatch) {
      const declarationStart = skipWhitespace(masked, afterKeyword + variableMatch[0].length);
      for (const name of parseVariableDeclarationNames(masked, declarationStart)) exportsSet.add(name);
      continue;
    }

    if (rest.startsWith('{')) {
      const close = findMatchingBrace(masked, afterKeyword);
      if (close === -1) continue;
      const block = masked.slice(afterKeyword + 1, close);
      const originals = new Set();
      for (const part of splitTopLevel(block, ',')) {
        const item = part.trim();
        if (!item) continue;
        const spec = parseExportSpecifierItem(item);
        if (!spec) continue;
        if (spec.exported !== 'default') exportsSet.add(spec.exported);
        if (spec.local !== 'default') originals.add(spec.local);
      }
      const fromMatch = /^\s*from\s*(['"])((?:\\.|[^'"\\])*)\1/.exec(noComments.slice(close + 1));
      if (fromMatch && originals.size > 0) {
        references.push({ specifier: fromMatch[2], names: originals });
      }
      continue;
    }

    if (rest.startsWith('*')) {
      const fromMatch = /^\*\s*(?:as\s+([A-Za-z_$][\w$]*)\s*)?from\s*(['"])((?:\\.|[^'"\\])*)\2/.exec(
        noComments.slice(afterKeyword),
      );
      if (fromMatch) {
        if (fromMatch[1] && fromMatch[1] !== 'default') exportsSet.add(fromMatch[1]);
        references.push({ specifier: fromMatch[3], names: null });
      }
    }
  }
}

const STATIC_IMPORT_RE =
  /^import\s+(?:(?<default>[A-Za-z_$][\w$]*)\s*,?\s*)?(?<clause>\*\s+as\s+[A-Za-z_$][\w$]*|\{[\s\S]*?\})?\s*from\s*(?<q>['"])(?<spec>(?:\\.|[^'"\\])*)\k<q>/;

function scanImports(masked, noComments, references) {
  const keywordRe = /\bimport\b/g;
  let match;
  while ((match = keywordRe.exec(masked))) {
    const start = match.index;
    const afterKeyword = skipWhitespace(masked, start + 'import'.length);
    const next = masked[afterKeyword];

    if (next === '.') continue;

    if (next === '(') {
      const args = noComments.slice(skipWhitespace(noComments, afterKeyword + 1));
      const literalMatch = /^(?:'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"|`([^`]*)`)/.exec(args);
      if (literalMatch) {
        const specifier = literalMatch[1] ?? literalMatch[2] ?? literalMatch[3];
        if (specifier && !specifier.includes('${')) {
          references.push({ specifier, names: null });
        }
      }
      continue;
    }

    if (!isStatementStart(masked, start)) continue;

    const statement = STATIC_IMPORT_RE.exec(noComments.slice(start));
    if (!statement) continue;
    const { spec, clause } = statement.groups;
    if (!spec || !clause) continue;

    const trimmedClause = clause.trim();
    if (trimmedClause.startsWith('*')) {
      references.push({ specifier: spec, names: null });
      continue;
    }
    if (trimmedClause.startsWith('{')) {
      const inner = trimmedClause.slice(1, -1);
      const names = new Set();
      for (const part of splitTopLevel(inner, ',')) {
        const item = part.trim();
        if (!item) continue;
        const original = parseImportSpecifierItem(item);
        if (original && original !== 'default') names.add(original);
      }
      if (names.size > 0) references.push({ specifier: spec, names });
    }
  }
}

/**
 * Scan one module source and return its named exports (ignoring default) plus
 * all module references it makes through imports, re-exports, and dynamic
 * import string literals. `names === null` means the whole target is referenced.
 */
export function scanModule(source) {
  const masked = maskCommentsAndStrings(source);
  const noComments = stripCommentsOnly(source);
  const exports = new Set();
  const references = [];
  scanExports(masked, noComments, exports, references);
  scanImports(masked, noComments, references);
  return { exports, references };
}

function listFiles(dir, extensions) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFiles(full, extensions));
    } else if (entry.isFile() && extensions.has(extname(entry.name).toLowerCase())) {
      files.push(full);
    }
  }
  return files;
}

function isFile(filePath) {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function resolveRelativeSpecifier(importingFile, specifier) {
  const clean = specifier.split(/[?#]/)[0];
  if (!clean.startsWith('.')) return null;
  const base = resolve(dirname(importingFile), clean);
  const candidates = [base];
  if (!extname(base)) {
    candidates.push(`${base}.js`, `${base}.mjs`, join(base, 'index.js'), join(base, 'index.mjs'));
  }
  for (const candidate of candidates) {
    if (isFile(candidate)) return resolve(candidate);
  }
  return null;
}

function toPosixPath(filePath) {
  return filePath.split(sep).join('/');
}

function isAllowlisted(allowlist, relPath, exportName) {
  return allowlist.some((entry) => entry === `${relPath}:${exportName}` || entry === exportName);
}

/**
 * Analyze a project root with `src/` and optional `tests/` and `scripts/`
 * directories and return unused named exports found in `src/**\/*.js`.
 */
export function analyzeUnusedExports({ rootDir = process.cwd(), allowlist = EXPORT_ALLOWLIST } = {}) {
  const root = resolve(rootDir);
  const srcFiles = listFiles(join(root, 'src'), SCANNED_SRC_EXTENSIONS);
  const srcSet = new Set(srcFiles.map((file) => resolve(file)));
  const referenceFiles = new Set([
    ...srcSet,
    ...listFiles(join(root, 'tests'), SCANNED_REFERENCE_EXTENSIONS).map((file) => resolve(file)),
    ...listFiles(join(root, 'scripts'), SCANNED_REFERENCE_EXTENSIONS).map((file) => resolve(file)),
  ]);

  const exportsByFile = new Map();
  const referencedByFile = new Map();
  const wildcardModules = new Set();

  for (const file of [...referenceFiles].sort()) {
    let source;
    try {
      source = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const { exports, references } = scanModule(source);
    if (srcSet.has(file) && exports.size > 0) exportsByFile.set(file, exports);
    for (const reference of references) {
      const target = resolveRelativeSpecifier(file, reference.specifier);
      if (!target || !srcSet.has(target)) continue;
      if (reference.names === null) {
        wildcardModules.add(target);
        continue;
      }
      let names = referencedByFile.get(target);
      if (!names) {
        names = new Set();
        referencedByFile.set(target, names);
      }
      for (const name of reference.names) names.add(name);
    }
  }

  const unused = [];
  let exportCount = 0;
  for (const [file, names] of exportsByFile) {
    exportCount += names.size;
    if (wildcardModules.has(file)) continue;
    const referenced = referencedByFile.get(file);
    const relPath = toPosixPath(relative(root, file));
    for (const name of names) {
      if (referenced && referenced.has(name)) continue;
      if (isAllowlisted(allowlist, relPath, name)) continue;
      unused.push({ file: relPath, name, location: `${relPath}:${name}` });
    }
  }
  unused.sort((a, b) =>
    a.file < b.file ? -1 : a.file > b.file ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );

  return {
    unused,
    exportCount,
    filesScanned: srcFiles.length,
    referenceFilesScanned: referenceFiles.size,
  };
}

export function runCli({
  rootDir = process.cwd(),
  allowlist = EXPORT_ALLOWLIST,
  log = console.log,
  error = console.error,
} = {}) {
  const result = analyzeUnusedExports({ rootDir, allowlist });
  if (result.unused.length === 0) {
    log(
      `Unused export check passed: ${result.exportCount} named exports in ${result.filesScanned} src files are referenced (${result.referenceFilesScanned} files scanned).`,
    );
    return 0;
  }
  error(`Found ${result.unused.length} unused named export(s):`);
  for (const item of result.unused) error(item.location);
  return 1;
}

const isCliEntry =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isCliEntry) {
  process.exitCode = runCli();
}
