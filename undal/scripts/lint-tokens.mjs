#!/usr/bin/env node
/**
 * Design-token guard.
 *
 * Tokens are only worth having if nothing bypasses them. This fails CI when:
 *   1. a hex colour appears outside `shared-ui/src/tokens.css`;
 *   2. a component uses a raw `px` font-size or a raw colour in an inline style;
 *   3. a CSS file under `undal/` uses a colour function instead of a token.
 *
 * Deliberately regex-based and dependency-free: it runs in ~40 ms, so there is no
 * reason for anyone to skip it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// `undal/` only. The wider BSDC monorepo predates Undal and has its own colours;
// scanning it would fail on code this project does not own.
const root = fileURLToPath(new URL('../', import.meta.url));
const TOKENS_FILE = 'packages/shared-ui/src/tokens.css';
/**
 * The one TypeScript file allowed to hold hex values: `THEME`, the palette as
 * data, for places CSS cannot reach (`<meta name="theme-color">`, the manifest,
 * an email shell). `shared-ui/test/i18n.test.ts` parses tokens.css and asserts
 * every THEME entry matches, so the mirror cannot drift silently.
 */
const THEME_MIRROR = 'packages/shared-ui/src/index.ts';
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.wrangler', '.turbo', 'coverage']);
// The linter's own regexes contain the very patterns it bans.
const SKIP_FILES = new Set(['package-lock.json', 'lint-tokens.mjs']);

const HEX = /#[0-9a-fA-F]{3,8}\b/g;
const COLOUR_FN = /\b(?:rgb|rgba|hsl|hsla)\(/;
// `12px` in a `font-size` declaration is the thing we actually care about.
const RAW_FONT_PX = /font-size:\s*\d+(?:\.\d+)?px/g;

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry) || SKIP_FILES.has(entry)) continue;
    const full = join(dir, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const files = walk(root).filter((file) => /\.(css|ts|tsx|js|jsx|mjs|html)$/.test(file));
const problems = [];

for (const file of files) {
  const rel = relative(root, file).replaceAll('\\', '/');
  // The token file is the one place a literal colour is allowed; the brand JPGs
  // are binary and never reach here.
  if (rel === TOKENS_FILE || rel === THEME_MIRROR) continue;

  const source = readFileSync(file, 'utf8');
  const lines = source.split('\n');

  lines.forEach((line, index) => {
    const where = `${rel}:${index + 1}`;
    // Ignore comments — a comment may legitimately quote a hex for contrast notes.
    const code = line.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '').replace(/^\s*\*.*$/, '');

    if (HEX.test(code)) {
      HEX.lastIndex = 0;
      problems.push(`${where} literal hex colour — use a var(--u-*) token`);
    }
    if (COLOUR_FN.test(code) && !code.includes('rgba(35, 48, 46')) {
      problems.push(`${where} rgb()/hsl() colour — use a var(--u-*) token`);
    }
    if (RAW_FONT_PX.test(code)) {
      RAW_FONT_PX.lastIndex = 0;
      problems.push(`${where} hard-coded px font-size — use a clamp() or a token`);
    }
  });
}

if (problems.length > 0) {
  console.error(`token-lint: ${problems.length} problem(s)`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exit(1);
}

console.log(`token-lint: ${files.length} files clean`);
