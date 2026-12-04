#!/usr/bin/env node
/**
 * Undal CI Quality Gate Enforcer
 * 1. Enforces strict <= 700 lines per source file across undal/.
 * 2. Enforces zero placeholders (TODO, FIXME, Not implemented) across undal/.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const MAX_LINES = 700;
const IGNORED_DIRS = new Set(['node_modules', 'dist', 'build', '.wrangler', '.gradle', '.pytest_cache', '__pycache__']);
const CHECKED_EXTS = new Set(['.ts', '.tsx', '.js', '.mjs', '.py', '.kt', '.kts', '.sql', '.css', '.html', '.yml', '.yaml', '.md']);
const FORBIDDEN_PATTERNS = [
  /\bTODO\b/,
  /\bFIXME\b/,
  /throw new Error\(["']Not implemented["']\)/i,
  /NotImplementedError/
];

const violations = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath);
    } else if (CHECKED_EXTS.has(path.extname(entry.name))) {
      const rel = path.relative(ROOT, fullPath);
      if (rel === 'scripts/check-quality-gates.mjs') continue;
      const content = fs.readFileSync(fullPath, 'utf8');
      const lines = content.split(/\r?\n/);
      if (lines.length > MAX_LINES) {
        violations.push(`[LINE_CAP] ${rel}: ${lines.length} lines (max ${MAX_LINES})`);
      }
      if (!rel.startsWith('docs/')) {
        lines.forEach((line, idx) => {
          for (const pattern of FORBIDDEN_PATTERNS) {
            if (pattern.test(line)) {
              violations.push(`[PLACEHOLDER] ${rel}:${idx + 1} matches ${pattern}`);
            }
          }
        });
      }
    }
  }
}

walk(ROOT);

if (violations.length > 0) {
  console.error('Undal quality gate FAILED:\n' + violations.join('\n'));
  process.exit(1);
}
console.log('Undal quality gate PASSED: all files <= 700 lines and zero placeholders.');
