#!/usr/bin/env node
/**
 * Do the handover documents still describe this tree?
 *
 * Sixteen documents, written across thirty responses, all pointing at files and at each
 * other. Two failures happen on their own and neither is visible in a proof or a test:
 *
 *   - a relative link to a file that has since moved or been renamed;
 *   - a reference to `docs/undal/NN-*.md` where `NN` is not a document that exists.
 *
 * The first is a broken link in the handover pack. The second is worse: a number that
 * reads as a document but resolves to nothing, which is how a reader concludes a piece
 * of work was skipped. Both are one grep each, so they are a gate.
 *
 * It also checks the property the whole set depends on: every numbered document is
 * listed in `README.md`, because a file nobody links to is a file nobody reads.
 *
 *   node scripts/lint-docs.mjs            # exit 1 on any problem
 *   node scripts/lint-docs.mjs --json
 */
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const DOCS = join(ROOT, '..', 'docs', 'undal');
const REPO = join(ROOT, '..');

/** Every markdown file in the docs set, by name. */
export function documents(dir = DOCS) {
  return readdirSync(dir).filter((name) => name.endsWith('.md')).sort();
}

/**
 * Every `[…](target)` in a markdown file, ignoring images and external URLs.
 * @param {string} text
 * @returns {Array<{target: string, line: number}>}
 */
export function links(text) {
  const out = [];
  for (const [index, line] of text.split('\n').entries()) {
    for (const match of line.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
      const target = match[1];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      out.push({ target, line: index + 1 });
    }
  }
  return out;
}

/** A token that looks like `NN-name.md`, which is how this set names its documents. */
const DOC_NAME = /\b(\d{2}-[a-z0-9-]+\.md)\b/g;

/**
 * References to a numbered document: `12-launch.md` or `docs/undal/13-…`.
 *
 * A line that has been struck through is skipped. This is not a formatting nicety: the
 * handover document has to be able to *name* a document that does not exist, because
 * "`03` pointed at ~~10-tracking.md~~, which was never written" is the finding. Writing
 * that finding without allowing it would mean describing the defect without naming it,
 * which is how a defect survives a rewrite. Markdown's `~~` is the marker, so the
 * exemption is visible in the rendered document rather than hidden in this comment.
 * @param {string} text
 * @returns {Array<{name: string, line: number}>}
 */
export function docReferences(text) {
  const out = [];
  for (const [index, line] of text.split('\n').entries()) {
    if (/~~[^~]*~~/.test(line)) continue;
    for (const match of line.matchAll(DOC_NAME)) {
      out.push({ name: match[1], line: index + 1 });
    }
  }
  return out;
}

/**
 * @param {string} [dir]
 * @returns {Array<{file: string, line: number, problem: string}>}
 */
export function lint(dir = DOCS) {
  const problems = [];
  const present = new Set(documents(dir));
  const readme = readFileSync(join(dir, 'README.md'), 'utf8');

  for (const name of [...present].sort()) {
    const path = join(dir, name);
    const text = readFileSync(path, 'utf8');

    for (const link of links(text)) {
      // Anchors are stripped: `04-api-surface.md#roles` names the file, and the heading
      // check below would be a markdown parser. A missing *file* is the failure that
      // costs a reader time.
      const target = link.target.split('#')[0];
      if (target === '') continue;
      const resolved = resolve(dirname(path), target);
      if (!existsSync(resolved)) {
        problems.push({ file: name, line: link.line, problem: `link target does not exist: ${link.target}` });
        continue;
      }
      if (statSync(resolved).isDirectory()) {
        problems.push({ file: name, line: link.line, problem: `link points at a directory: ${link.target}` });
      }
    }

    for (const reference of docReferences(text)) {
      if (!present.has(reference.name) && !existsSync(join(dir, reference.name))) {
        problems.push({
          file: name,
          line: reference.line,
          problem: `names a document that does not exist: ${reference.name}`,
        });
      }
    }

    // The README is the index; every other document must appear in it. A document that
    // exists but is unlisted is one a reader will not find, which is the same as absent
    // except that it still rots.
    if (name !== 'README.md' && !readme.includes(name)) {
      problems.push({ file: name, line: 1, problem: 'not listed in README.md' });
    }
  }

  // The reverse: an index row that names a file that is gone is a promise of a document.
  for (const reference of docReferences(readme)) {
    if (!present.has(reference.name)) {
      problems.push({ file: 'README.md', line: reference.line, problem: `index names a missing document: ${reference.name}` });
    }
  }

  void REPO;
  return problems;
}

if (process.argv[1]?.endsWith('lint-docs.mjs')) {
  const problems = lint();
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify({ problems }, null, 2)}\n`);
  } else if (problems.length === 0) {
    console.log(`✓ ${documents().length} document(s): every link resolves, every reference exists, every file is indexed`);
  } else {
    for (const problem of problems) console.error(`✗ ${problem.file}:${problem.line} — ${problem.problem}`);
    console.error(`\n✗ ${problems.length} documentation problem(s)`);
  }
  process.exit(problems.length === 0 ? 0 : 1);
}
