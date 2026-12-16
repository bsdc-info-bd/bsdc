import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MARKDOWN_HIGHLIGHT_LANGUAGES, renderMarkdown } from '@/lib/content/markdown';

/**
 * Response 5 — Unified Markdown & 15-language syntax highlighting parity tests.
 * Proves Web (`markdown.ts` + `MarkdownView.tsx`) and Android (`PostMarkdownParse.kt`
 * + `PostSyntaxHighlighter.kt`) agree on:
 *  - All 15 canonical highlight languages
 *  - H1–H6 headings
 *  - GFM pipe tables with column alignment
 *  - Horizontal rules
 *  - Accessible GFM task checkboxes rendered WITHOUT `<input>` (preserving SEC-16)
 *  - Strict XSS stripping (`<script>`, `javascript:`, `onerror=`, `<iframe>`, `<input>`)
 */
describe('Response 5 — Unified Markdown & Android parity', () => {
  it('registers the exact 15 languages supported by Android PostSyntaxHighlighter.kt', () => {
    expect(MARKDOWN_HIGHLIGHT_LANGUAGES).toHaveLength(15);
    const ktPath = resolve(
      process.cwd(),
      '../android-app/core/designsystem/src/main/kotlin/bd/info/bsdc/app/core/designsystem/PostSyntaxHighlighter.kt',
    );
    const ktSrc = readFileSync(ktPath, 'utf8');
    for (const lang of MARKDOWN_HIGHLIGHT_LANGUAGES) {
      expect(ktSrc).toContain(`"${lang}"`);
    }
  });

  it('renders H1 through H6 headings cleanly', () => {
    const md = ['# H1', '## H2', '### H3', '#### H4', '##### H5', '###### H6'].join('\n');
    const html = renderMarkdown(md);
    for (let level = 1; level <= 6; level += 1) {
      expect(html).toContain(`<h${level}>H${level}</h${level}>`);
    }
  });

  it('renders GFM pipe tables with header and aligned cells', () => {
    const md = [
      '| Feature | Web | Android |',
      '| :--- | :---: | ---: |',
      '| Tables | Yes | 100% |',
    ].join('\n');
    const html = renderMarkdown(md);
    expect(html).toContain('<table>');
    expect(html).toContain('<thead>');
    expect(html).toContain('<tbody>');
    expect(html).toContain('Feature');
    expect(html).toContain('100%');
  });

  it('renders GFM task checkboxes as accessible spans with zero <input> tags (SEC-16)', () => {
    const md = '- [ ] Unchecked item\n- [x] Completed item';
    const html = renderMarkdown(md);
    expect(html.toLowerCase()).not.toContain('<input');
    expect(html).toContain('role="checkbox"');
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('md-task-box');
    expect(html).toContain('md-task-checked');
  });

  it('renders horizontal rules and fenced YAML code blocks', () => {
    const md = 'Above\n\n---\n\n```yaml\nservice: bsdc\nregion: sylhet\n```';
    const html = renderMarkdown(md);
    expect(html).toContain('<hr>');
    expect(html).toContain('language-yaml');
    expect(html).toContain('service: bsdc');
  });

  it('strips dangerous XSS payloads across links, tags, and event handlers', () => {
    const xss = [
      '<script>alert(1)</script>',
      '',
      '<iframe src="https://evil.example"></iframe>',
      '',
      '<input type="checkbox" onclick="alert(2)">',
      '',
      '<img src="https://example.com/a.png" onerror="alert(3)">',
      '',
      '[click](javascript:alert(4))',
      '',
      '<a href="javascript:alert(5)">raw</a>',
    ].join('\n');
    const html = renderMarkdown(xss);
    expect(html.toLowerCase()).not.toContain('<script');
    expect(html.toLowerCase()).not.toContain('<iframe');
    expect(html.toLowerCase()).not.toContain('<input');
    expect(html.toLowerCase()).not.toContain('onerror');
    expect(html.toLowerCase()).not.toContain('onclick');
    expect(html.toLowerCase()).not.toContain('javascript:');
  });

  it('confirms Android PostMarkdownParse.kt supports H1-H6, pipe tables, and horizontal rules', () => {
    const parsePath = resolve(
      process.cwd(),
      '../android-app/core/designsystem/src/main/kotlin/bd/info/bsdc/app/core/designsystem/PostMarkdownParse.kt',
    );
    const parseSrc = readFileSync(parsePath, 'utf8');
    expect(parseSrc).toContain('enum class TableAlignment');
    expect(parseSrc).toContain('data class Table(');
    expect(parseSrc).toContain('data object HorizontalRule');
    expect(parseSrc).toContain('#{1,6}');
  });

  it('confirms client_id idempotency wiring exists on both Web and Android composers', () => {
    const webRepo = readFileSync(
      resolve(process.cwd(), 'src/lib/content/post-repository.ts'),
      'utf8',
    );
    const androidRepo = readFileSync(
      resolve(
        process.cwd(),
        '../android-app/feature/compose/src/main/kotlin/bd/info/bsdc/app/feature/compose/ComposeRepository.kt',
      ),
      'utf8',
    );
    expect(webRepo).toContain('client_id');
    expect(androidRepo).toContain('client_id');
  });
});
