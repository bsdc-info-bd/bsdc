/**
 * The Kotlin scanner, tested on the shapes it exists to catch.
 *
 * There is no JDK in this sandbox, so CI is the only thing that has ever parsed a `.kt`
 * file. Response 30 recorded six consecutive red pushes for exactly that reason. The
 * scanner is not a compiler — it answers two questions, "are the brackets balanced" and
 * "which string am I inside" — so the tests below are the four ways those two questions
 * have actually been answered wrongly by a human:
 *
 *   1. a brace lost after an `if/else` chain;
 *   2. a `"` that should have been `\"` inside a string;
 *   3. a `$` that should have been `${…}`, now eating the next brace;
 *   4. an interpolation that never closes.
 *
 * Plus the four shapes that must stay legal, each of which broke an earlier draft of the
 * scanner: `0xFF213D35`, a backticked test name with an apostrophe, a raw string holding
 * a quote, and a nested block comment.
 */
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  audit,
  conventions,
  firstCodeOutsideComments,
  kotlinFiles,
  scan,
  unresolved,
} from '../../../scripts/lint-kotlin.mjs';

const problems = (source: string) => scan(source).map((entry) => entry.problem);

describe('the Kotlin scanner: it catches', () => {
  it('a missing closing brace', () => {
    const found = problems('package a\nfun f() {\n  if (true) {\n    println(1)\n}\n');
    expect(found.some((text) => text.includes('`{` is never closed'))).toBe(true);
  });

  it('an extra closing brace', () => {
    const found = problems('package a\nfun f() {}\n}\n');
    expect(found.some((text) => text.includes('closes nothing'))).toBe(true);
  });

  it('a brace that closes the wrong opener', () => {
    const found = problems('package a\nval x = f(a, b}\n');
    expect(found.some((text) => text.includes("closes `(`"))).toBe(true);
  });

  it('a string broken by an unescaped quote is NOT claimed — see the header', () => {
    // `"say "hello" now"` is two literals round an identifier: even quotes, balanced
    // brackets, invisible to a scanner. A heuristic was written for it and deleted, because
    // it flagged the legal `"a" to "b"`. This test pins the honest behaviour: the scanner
    // stays silent, and the compiler is the thing that catches it.
    expect(problems('package a\nval s = "say "hello" now"\n')).toEqual([]);
  });

  it('a string that spans a raw newline', () => {
    const found = problems('package a\nval s = "unterminated\nval t = 1\n');
    expect(found.length).toBeGreaterThan(0);
  });

  it('an interpolation that never closes', () => {
    const found = problems('package a\nval s = "total ${x"\n');
    expect(found.some((text) => text.includes('`{` is never closed'))).toBe(true);
  });

  it('a block comment that never closes', () => {
    const found = problems('package a\n/* one /* two */\nfun f() {}\n');
    expect(found.some((text) => text.includes('block comment'))).toBe(true);
  });

  it('a nested block comment is legal and must not be reported', () => {
    expect(problems('package a\n/* one /* two */ three */\nfun f() {}\n')).toEqual([]);
  });

  it('a raw string that never closes', () => {
    const found = problems('package a\nval s = """never\nfun f() {}\n');
    expect(found.some((text) => text.includes('raw string is never closed'))).toBe(true);
  });
});

describe('the Kotlin scanner: it leaves alone', () => {
  it('an interpolation with a call inside it', () => {
    expect(problems('package a\nval s = "n=${items.size} of ${list.joinToString()}"\n')).toEqual([]);
  });

  it('a nested interpolation', () => {
    expect(problems('package a\nval s = "${if (a) "${b}" else "c"}"\n')).toEqual([]);
  });

  it('an escaped quote and an escaped dollar', () => {
    expect(problems('package a\nval s = "he said \\"hi\\" for \\$5"\n')).toEqual([]);
  });

  it('a hex colour literal, which has no dedicated Kotlin syntax', () => {
    // `0xFF213D35` used to open a character literal at the `'`-shaped apostrophe that
    // the scanner mistook for a quote two tokens later.
    expect(problems('package a\nval c = Color(0xFF213D35)\n')).toEqual([]);
  });

  it("a backticked test name holding an apostrophe", () => {
    expect(problems("package a\nfun `apply-to-all copies one day's hours`() {}\n")).toEqual([]);
  });

  it('a character literal with an escape', () => {
    expect(problems("package a\nval c = '\\n'\nval d = 'x'\n")).toEqual([]);
  });

  it('a URL inside a string, full of slashes', () => {
    expect(problems('package a\nval u = "https://core.api.undal.bsdc.info.bd/v1/orders"\n')).toEqual(
      [],
    );
  });
});

describe('the Kotlin conventions', () => {
  it('requires a package declaration', () => {
    expect(conventions('import a.b\n', 'x.kt')).toHaveLength(1);
    expect(conventions('// a comment\n\npackage a.b\n', 'x.kt')).toEqual([]);
  });

  it('refuses a shipped TODO', () => {
    expect(conventions('package a\nfun f() { TODO("later") }\n', 'x.kt')).toHaveLength(1);
  });

  it('passes on every file in this repository', () => {
    expect(audit()).toEqual([]);
    expect(kotlinFiles().length).toBeGreaterThan(30);
  });

  it("checks every Kotlin file, including the three flavours' tests", () => {
    const names = kotlinFiles().map((path) => path.replace(/\\/g, '/'));
    expect(names.some((name) => name.includes('src/testRider/'))).toBe(true);
    expect(names.some((name) => name.includes('src/testVendor/'))).toBe(true);
    expect(names.some((name) => name.includes('src/testCustomer/'))).toBe(true);
  });

  it('finds the package line after a multi-line header, not inside it', () => {
    // The bug this pins: the scanner skipped the line that opens a block comment and then
    // treated the comment's second line as the file's first statement, so every file with
    // a header longer than one line was reported as missing a `package` declaration. It
    // went unnoticed because no Kotlin file had been added since the check was written.
    const header = ['/**', ' * A header.', ' *', ' * Two paragraphs.', ' */'].join('\n');
    const source = `${header}\npackage bd.info.undal.app.core\n\nobject X\n`;
    expect(firstCodeOutsideComments(source.split('\n'))).toBe(5);
    expect(conventions(source, 'X.kt')).toEqual([]);
  });

  it('still reports a file whose first statement is not a package', () => {
    const source = '// a comment\n\nobject X\n';
    expect(conventions(source, 'X.kt')).toEqual([
      { file: 'X.kt', line: 3, problem: 'the first statement is not a `package` declaration' },
    ]);
  });

  it('returns -1 for a file that is only comments, rather than pointing at line 0', () => {
    expect(firstCodeOutsideComments(['// nothing', '', '/* still', '   nothing */'])).toBe(-1);
  });

  it('keeps every Kotlin file inside the 700-line budget', () => {
    // A second copy of the budget rule, because Gradle does not read `file-size.mjs`.
    for (const path of kotlinFiles()) {
      const lines = readFileSync(path, 'utf8').split('\n').length;
      expect(lines, relative(process.cwd(), path)).toBeLessThanOrEqual(700);
    }
  });
});

describe('the unresolved-import rule', () => {
  const api = {
    file: 'data/net/Api.kt',
    source:
      'package bd.info.undal.app.net\n' +
      'sealed interface ApiResult<out T> { data class Ok<T>(val value: T) : ApiResult<T> }\n',
  };

  it('reports a type declared in another package with no import', () => {
    // The defect that produced `One type argument expected. Use class 'Ok'` twice: an
    // `ApiResult<...>` signature and no `import bd.info.undal.app.net.ApiResult`.
    const found = unresolved([
      api,
      {
        file: 'customer/data/TrackingDtos.kt',
        source:
          'package bd.info.undal.app.customer.data\n' +
          'interface C { suspend fun addresses(): ApiResult<List<String>> }\n',
      },
    ]);
    expect(found).toHaveLength(1);
    expect(found[0]?.problem).toContain('`ApiResult` is declared in `bd.info.undal.app.net`');
    expect(found[0]?.file).toBe('customer/data/TrackingDtos.kt');
  });

  it('says nothing once the import is there', () => {
    expect(
      unresolved([
        api,
        {
          file: 'customer/data/TrackingDtos.kt',
          source:
            'package bd.info.undal.app.customer.data\n' +
            'import bd.info.undal.app.net.ApiResult\n' +
            'interface C { suspend fun addresses(): ApiResult<List<String>> }\n',
        },
      ]),
    ).toEqual([]);
  });

  it('leaves a same-package declaration alone, because Kotlin does not need an import', () => {
    expect(
      unresolved([
        api,
        {
          file: 'data/net/Extra.kt',
          source: 'package bd.info.undal.app.net\nclass Extra(val held: ApiResult<Int>)\n',
        },
      ]),
    ).toEqual([]);
  });

  it('leaves a name in KDoc and a string alone', () => {
    // The first draft of this rule stripped comments with a regex and reported every
    // capitalised word in the prose above a declaration. The prose is not code.
    expect(
      unresolved([
        api,
        {
          file: 'core/Money.kt',
          source:
            'package bd.info.undal.app.core\n' +
            '/** The ApiResult the screen checks, in prose. */\n' +
            'class Money { val note = "an ApiResult in a string" }\n',
        },
      ]),
    ).toEqual([]);
  });

  it('leaves a wildcard import alone, because it may supply the name', () => {
    expect(
      unresolved([
        api,
        {
          file: 'core/Money.kt',
          source:
            'package bd.info.undal.app.core\n' +
            'import bd.info.undal.app.net.*\n' +
            'class Money(val held: ApiResult<Int>)\n',
        },
      ]),
    ).toEqual([]);
  });

  it('leaves a qualified use alone, because it needs no import', () => {
    expect(
      unresolved([
        api,
        {
          file: 'core/Money.kt',
          source:
            'package bd.info.undal.app.core\n' +
            'class Money(val held: bd.info.undal.app.net.ApiResult<Int>)\n',
        },
      ]),
    ).toEqual([]);
  });

  it('says nothing about a name two packages both declare, which is not this rule\'s call', () => {
    // `Ok`, `Refused` and `Failed` are declared in more than one sealed hierarchy here.
    // Reporting an ambiguous name would be guessing which one the reader meant.
    expect(
      unresolved([
        { file: 'a/One.kt', source: 'package a\nclass Ok(val value: Int)\n' },
        { file: 'b/Two.kt', source: 'package b\nclass Ok(val value: Int)\n' },
        { file: 'c/Three.kt', source: 'package c\nclass Uses(val held: Ok)\n' },
      ]),
    ).toEqual([]);
  });

  it('finds nothing in this repository, which is the assertion that matters', () => {
    // A rule that only ever runs on fixtures is a rule that will be wrong on the tree.
    // This one runs on all 166 files every lint, and this test is why that is not silent.
    expect(
      unresolved(
        kotlinFiles().map((path) => ({ file: path, source: readFileSync(path, 'utf8') })),
      ),
    ).toEqual([]);
  });
});
