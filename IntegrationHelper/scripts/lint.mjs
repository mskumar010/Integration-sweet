#!/usr/bin/env node

/**
 * Zero-dependency static security & extension-engineer lint checks for Integration Sweet.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'src');

function collectFiles(dir, exts) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

const errors = [];

for (const file of collectFiles(srcDir, ['.ts'])) {
  const rel = path.relative(rootDir, file);
  const content = fs.readFileSync(file, 'utf8');
  const lines = content.split(/\r?\n/);

  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    // Strip single-line comment suffix only for simple pattern checks
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;

    if (/\beval\s*\(/.test(line) || /\bnew\s+Function\b/.test(line)) {
      errors.push(`${rel}:${lineNo} Forbidden dynamic code execution (eval / new Function)`);
    }
    if (/\.insertAdjacentHTML\s*\(/.test(line) || /document\.write\s*\(/.test(line)) {
      errors.push(`${rel}:${lineNo} Forbidden DOM HTML injection (insertAdjacentHTML / document.write)`);
    }
    if (/\.innerHTML\s*=/.test(line) && !/\.innerHTML\s*=\s*['"]['"]\s*;?/.test(line)) {
      // Allow static SVG literal helper only inside icons.ts / explicit static clear; forbid interpolation
      if (/\$\{/.test(line) || (!rel.endsWith('icons.ts') && !/['"][^'"]*['"]\s*;?$/.test(trimmed))) {
        errors.push(`${rel}:${lineNo} Unsafe dynamic innerHTML assignment`);
      }
    }
    if (/\bconsole\.(log|debug|info|warn|error)\s*\(/.test(line) && !rel.endsWith('logger.ts')) {
      errors.push(`${rel}:${lineNo} Use scoped logger instead of raw console.*`);
    }
  });
}

const styleCssPath = path.join(srcDir, 'content', 'style.css');
if (fs.existsSync(styleCssPath)) {
  const css = fs.readFileSync(styleCssPath, 'utf8');
  if (/body\.ih-drawer-open|margin-right:\s*380px\s*!important/i.test(css)) {
    errors.push('src/content/style.css contains forbidden body margin-right !important layout push');
  }
}

if (errors.length > 0) {
  console.error('[lint] Failed with violations:');
  for (const err of errors) {
    console.error('  -', err);
  }
  process.exit(1);
}

console.log('[lint] Passed static security and hygiene checks.');
