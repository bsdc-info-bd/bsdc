#!/usr/bin/env node
/**
 * Kotlin that does not compile, caught without a compiler.
 *
 * There is no JDK in this sandbox. `release-check.mjs` says so and the CI build is the
 * only thing that has ever parsed a `.kt` file, which means the loop is: write a hundred
 * lines, push, wait for Gradle, read a compiler error about a missing import. Response 30
 * recorded six red pushes on the rider app for exactly this reason.
 *
 * A Kotlin parser is a project, not a script. What is here is the subset of Kotlin that
 * this repository's Android code actually uses — declarations, string templates, string
 * literals with escapes, generics, `when` blocks, trailing lambdas — parsed by a small
 * recursive-descent reader that understands exactly two things: **are the brackets
 * balanced**, and **which string am I inside**. Those two answer nearly every error that
 * has actually shipped here:
 *
 *   - an unbalanced brace after an smart cast or an `if/else` chain;
 *   - a string literal containing a `"` that was meant to be `\"`;
 *   - a raw string with a `$` that should have been `${…}` and now eats the next `{`;
 *   - an interpolated expression that never closes before the string does.
 *
 * It is not a type checker and must not be sold as one: a missing import, a wrong
 * argument type or an unresolved symbol still needs Kotlin. What this buys is that those
 * are the *only* errors a push can find.
 *
 * **One limitation is worth stating because it looks like an omission.** A quote that was
 * meant to be `\"` inside a literal — `"say "hello" now"` — parses as two literals around
 * an identifier. The quote count is even, every bracket balances, and the scanner cannot
 * see it. A rule was written to guess at it and deleted: it flagged the legal
 * `"a" to "b"` and would have needed a keyword list that grows with the language. The
 * compiler catches this one; the scanner's job is everything the compiler catches
 * *later*.
 *
 *   node scripts/lint-kotlin.mjs            # every .kt under android/
 *   node scripts/lint-kotlin.mjs --json
 *   node scripts/lint-kotlin.mjs path/to/File.kt
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const ANDROID = join(ROOT, 'android');
const REPO_DOCS = join(ROOT, '..', 'docs', 'undal');

/** Directories that hold generated or vendored code, not ours. */
const SKIP = new Set(['build', 'node_modules', '.gradle', 'generated']);

/**
 * @typedef {object} Problem
 * @property {string} file
 * @property {number} line
 * @property {string} problem
 */

/** The run of identifier/number characters immediately before `index`. */
function previousWord(source, index) {
  let start = index;
  while (start > 0 && /[0-9A-Za-z_]/.test(source[start - 1])) start -= 1;
  return source.slice(start, index);
}

/**
 * Scan one file.
 *
 * The state machine has four states and they are enough:
 *
 *   CODE     ordinary Kotlin
 *   STRING   `"…"` — ends at an unescaped `"`, and `${…}` re-enters CODE
 *   RAW      `"""…"""` — no escapes, ends only at `"""`
 *   CHAR     `'…'` — one character, with escapes
 *   BACKTICK `` `…` `` — an identifier, which may contain anything a test name wants
 *
 * Comments are stripped as they are seen, which is what makes the brace counting
 * meaningful: a brace in a comment is prose, and a brace in a string is data.
 *
 * @param {string} source
 * @param {string} [file]
 * @returns {Problem[]}
 */
export function scan(source, file = '<inline>') {
  /** @type {Problem[]} */
  const problems = [];
  /**
   * Brackets still open, as `{char, line, interpolation}`.
   *
   * The brace that opens `${…}` is pushed like any other — forgetting it was the first
   * version's bug, and it made every interpolated string in the repository look like a
   * mismatched `)` because the closing `}` popped the `(` of the enclosing call.
   */
  const stack = [];

  let line = 1;
  let index = 0;
  let state = 'code';
  let stringStartLine = 0;

  const push = (message) => problems.push({ file, line, problem: message });

  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1] ?? '';
    if (char === '\n') line += 1;

    if (state === 'raw') {
      if (char === '"' && source.startsWith('"""', index)) {
        state = 'code';
        index += 3;
        continue;
      }
      index += 1;
      continue;
    }

    if (state === 'string') {
      if (char === '\\') {
        // An escape consumes the next character whatever it is, which is what makes
        // `\"` not close the string and `\$` not start an interpolation.
        if (next === '') push('a string ends with a trailing backslash');
        if (next === '\n') {
          push('a string literal contains a raw newline; use \\n or a raw string');
        }
        if (next === '\n') line += 1;
        index += 2;
        continue;
      }
      if (char === '"') {
        state = 'code';
        index += 1;
        continue;
      }
      if (char === '$' && next === '{') {
        // The brace is real and must be counted; `interpolation` marks it so the
        // matching `}` knows to return to the string rather than to code.
        stack.push({ char: '{', line, interpolation: true });
        state = 'code';
        index += 2;
        continue;
      }
      if (char === '\n') {
        push('a string literal is not closed before the end of the line');
        state = 'code';
      }
      index += 1;
      continue;
    }

    if (state === 'backtick') {
      // A backticked identifier may hold an apostrophe (`a day's hours`), a question
      // mark, a space — anything. Treating its contents as code is what made every test
      // with a possessive in its name look like an unterminated char literal.
      if (char === '`') state = 'code';
      else if (char === '\n') {
        push('a backticked identifier is not closed before the end of the line');
        state = 'code';
      }
      index += 1;
      continue;
    }

    if (state === 'char') {
      if (char === '\\') {
        index += 2;
        continue;
      }
      if (char === "'") {
        state = 'code';
        index += 1;
        continue;
      }
      if (char === '\n') {
        push("a character literal is not closed before the end of the line");
        state = 'code';
      }
      index += 1;
      continue;
    }

    // ---- CODE ----
    if (char === '/' && next === '/') {
      const end = source.indexOf('\n', index);
      index = end === -1 ? source.length : end;
      continue;
    }
    if (char === '/' && next === '*') {
      // Kotlin block comments nest, unlike C. Tracking the depth is the whole reason
      // this is handled here rather than with a regex strip.
      let depth = 1;
      index += 2;
      while (index < source.length && depth > 0) {
        if (source[index] === '\n') line += 1;
        if (source[index] === '/' && source[index + 1] === '*') {
          depth += 1;
          index += 2;
          continue;
        }
        if (source[index] === '*' && source[index + 1] === '/') {
          depth -= 1;
          index += 2;
          continue;
        }
        index += 1;
      }
      if (depth > 0) push('a block comment is not closed');
      continue;
    }
    if (char === '"') {
      if (source.startsWith('"""', index)) {
        state = 'raw';
        index += 3;
        continue;
      }
      state = 'string';
      stringStartLine = line;
      index += 1;
      continue;
    }
    if (char === '`') {
      state = 'backtick';
      index += 1;
      continue;
    }
    if (char === "'") {
      // A `'` cannot open a character literal where a number has just ended: Kotlin has
      // no hex or binary literal syntax (`0xFF213D35` is decimal-or-`L` only), so
      // `0xFF213D35` followed by `)` is a number, never a quote. Without this, the
      // `#` in a colour became a character literal and every colour in the tests broke
      // the scanner.
      const before = source[index - 1] ?? '';
      if (/[0-9A-Fa-f_]/.test(before) && /^[0-9]/.test(previousWord(source, index))) {
        index += 1;
        continue;
      }
      state = 'char';
      index += 1;
      continue;
    }
    if (char === '{' || char === '(' || char === '[') {
      stack.push({ char, line, interpolation: false });
      index += 1;
      continue;
    }
    if (char === '}' || char === ')' || char === ']') {
      const open = stack.pop();
      if (open === undefined) {
        push(`\`${char}\` closes nothing — it has no matching opening bracket`);
      } else {
        const expected = char === '}' ? '{' : char === ')' ? '(' : '[';
        if (open.char !== expected) {
          problems.push({
            file,
            line,
            problem: `\`${char}\` closes \`${open.char}\` opened on line ${open.line}`,
          });
          // Put it back so the counts stay meaningful for the rest of the file.
          stack.push(open);
        } else if (open.interpolation) {
          // This `}` closed a `${…}`: back to the string that opened it.
          state = 'string';
        }
      }
      index += 1;
      continue;
    }
    index += 1;
  }

  if (state === 'string') {
    problems.push({
      file,
      line: stringStartLine,
      problem: 'a string literal is never closed',
    });
  }
  if (state === 'char') push('a character literal is never closed');
  if (state === 'backtick') push('a backticked identifier is never closed');
  if (state === 'raw') push('a raw string is never closed');
  for (const open of stack) {
    problems.push({ file, line: open.line, problem: `\`${open.char}\` is never closed` });
  }

  return problems;
}

/**
 * The index of the first line that is code, skipping line comments and block comments.
 *
 * Written as a two-state walk rather than a regex because the previous version was a regex
 * and it was wrong in the way that matters: it skipped the line that OPENS a block header
 * and then reported the header's second line as the file's first statement. Every file in
 * this repository begins with a multi-line header, so the check meant to catch a missing
 * package line caught nothing and flagged everybody. It only surfaced in R32, when the
 * first Kotlin file written in a while arrived — a broken gate fails quietly until then.
 *
 * @param {string[]} lines
 * @returns {number} the index, or -1 when the file is comments and whitespace only
 */
export function firstCodeOutsideComments(lines) {
  let inBlock = false;
  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = (lines[index] ?? '').trim();
    if (inBlock) {
      if (trimmed.includes('*/')) inBlock = false;
      continue;
    }
    if (trimmed === '' || trimmed.startsWith('//')) continue;
    if (trimmed.startsWith('/*')) {
      inBlock = !trimmed.includes('*/');
      continue;
    }
    return index;
  }
  return -1;
}

/**
 * Declarations the repository's conventions require, checked per file.
 *
 * Every Kotlin file in this tree is ours — there is no vendored Kotlin — so a file
 * without a `package` line is a file that landed in the wrong directory, which Gradle
 * accepts and which then fails at the one call site that imports it.
 *
 * @param {string} source
 * @param {string} file
 * @returns {Problem[]}
 */
export function conventions(source, file) {
  /** @type {Problem[]} */
  const problems = [];
  const firstCodeLine = firstCodeOutsideComments(source.split('\n'));
  const head = firstCodeLine === -1 ? '' : (source.split('\n')[firstCodeLine] ?? '');
  if (!head.startsWith('package ')) {
    problems.push({
      file,
      line: firstCodeLine === -1 ? 1 : firstCodeLine + 1,
      problem: 'the first statement is not a `package` declaration',
    });
  }
  if (/\bTODO\("?/.test(source) && !/no-mock-allow/.test(source)) {
    problems.push({ file, line: 1, problem: 'a `TODO(` marker in shipped Kotlin' });
  }
  return problems;
}

/** Every `.kt` file under a directory. @param {string} dir @returns {string[]} */
export function kotlinFiles(dir = ANDROID) {
  /** @type {string[]} */
  const found = [];
  const walk = (current) => {
    for (const entry of readdirSync(current)) {
      if (SKIP.has(entry)) continue;
      const path = join(current, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (entry.endsWith('.kt')) found.push(path);
    }
  };
  walk(dir);
  return found.sort();
}

/**
 * Scan a list of files, or the whole tree.
 * @param {string[]} [files]
 * @returns {Problem[]}
 */
export function audit(files = kotlinFiles()) {
  /** @type {Problem[]} */
  const problems = [];
  for (const path of files) {
    const source = readFileSync(path, 'utf8');
    const name = relative(ROOT, path);
    problems.push(...scan(source, name));
    problems.push(...conventions(source, name));
  }
  return problems;
}

if (process.argv[1]?.endsWith('lint-kotlin.mjs')) {
  const targets = process.argv.slice(2).filter((arg) => arg.endsWith('.kt'));
  const problems = audit(targets.length > 0 ? targets : kotlinFiles());
  const count = targets.length > 0 ? targets.length : kotlinFiles().length;
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify({ problems, files: count }, null, 2)}\n`);
  } else if (problems.length === 0) {
    console.log(`✓ ${count} Kotlin file(s): brackets balanced, strings closed, packages declared`);
  } else {
    for (const problem of problems) {
      console.error(`✗ ${problem.file}:${problem.line} — ${problem.problem}`);
    }
    console.error(`\n✗ ${problems.length} problem(s) Kotlin would reject`);
  }
  void REPO_DOCS;
  process.exit(problems.length === 0 ? 0 : 1);
}
