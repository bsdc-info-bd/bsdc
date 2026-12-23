import createDomPurify from 'dompurify';
import { marked, type Tokens } from 'marked';

/**
 * Markdown rendering is always sanitised.
 *
 * marked produces HTML, DOMPurify removes anything executable, and the hooks
 * below force every external link to open safely and every image to load
 * lazily. Member content is never trusted, so this module is the only place
 * allowed to produce HTML for `dangerouslySetInnerHTML`.
 */
const ALLOWED_TAGS = [
  'p',
  'br',
  'hr',
  'strong',
  'em',
  'del',
  'u',
  'blockquote',
  'ul',
  'ol',
  'li',
  'a',
  'code',
  'pre',
  'span',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'img',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'figure',
  'figcaption',
];

const ALLOWED_ATTR = [
  'href',
  'title',
  'alt',
  'src',
  'class',
  'target',
  'rel',
  'loading',
  'role',
  'aria-checked',
  'aria-label',
  'align',
];

let configured = false;

const SAFE_CLASS_RE =
  /^(bsdc-code|language-[a-z0-9+#-]+|mention|hashtag|code-[a-z0-9-]+|md-[a-z0-9-]+)$/i;

function isSafeLinkHref(href: string): boolean {
  const trimmed = href.trim();
  if (trimmed === '' || trimmed.startsWith('#')) return true;
  if (trimmed.startsWith('//') || trimmed.includes('\\')) return false;
  if (trimmed.startsWith('/')) return true;
  return /^(https?:|mailto:)/i.test(trimmed);
}

function isSafeImageSrc(src: string): boolean {
  const trimmed = src.trim();
  if (trimmed === '' || trimmed.startsWith('//') || trimmed.includes('\\')) return false;
  if (trimmed.startsWith('/')) return true;
  return /^https:\/\//i.test(trimmed);
}

function purifier(): typeof createDomPurify {
  const instance = createDomPurify;
  if (!configured) {
    instance.addHook('afterSanitizeAttributes', (node) => {
      // Restrict arbitrary class attributes so markdown cannot inject UI gadget classes (SEC-16).
      const cls = node.getAttribute('class');
      if (cls !== null) {
        const filtered = cls
          .split(/\s+/)
          .filter((token) => SAFE_CLASS_RE.test(token))
          .join(' ');
        if (filtered.length > 0) node.setAttribute('class', filtered);
        else node.removeAttribute('class');
      }
      if (node.tagName === 'A') {
        const href = (node.getAttribute('href') ?? '').trim();
        if (!isSafeLinkHref(href)) {
          node.removeAttribute('href');
          node.removeAttribute('target');
          node.removeAttribute('rel');
          return;
        }
        const external = /^https?:\/\//i.test(href);
        if (external) {
          node.setAttribute('target', '_blank');
          // Member links are user generated: never pass authority on.
          node.setAttribute('rel', 'nofollow ugc noopener noreferrer');
        } else {
          node.removeAttribute('target');
          node.setAttribute('rel', 'noopener');
        }
      }
      if (node.tagName === 'IMG') {
        const src = (node.getAttribute('src') ?? '').trim();
        if (!isSafeImageSrc(src)) {
          node.removeAttribute('src');
        }
        node.setAttribute('loading', 'lazy');
        node.setAttribute('decoding', 'async');
        node.setAttribute('referrerpolicy', 'no-referrer');
      }
    });
    configured = true;
  }
  return instance;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const renderer = new marked.Renderer();

renderer.code = ({ text, lang }: Tokens.Code): string => {
  const language = (lang ?? '').replace(/[^a-z0-9+#-]/gi, '').toLowerCase();
  const className = language.length > 0 ? ` class="language-${language}"` : '';
  return `<pre class="bsdc-code"><code${className}>${escapeHtml(text)}</code></pre>`;
};

// Render GFM task list boxes (`- [ ]` / `- [x]`) as accessible non-interactive spans
// so `FORBID_TAGS: ['input']` stays intact for zero-trust XSS protection (SEC-16).
renderer.checkbox = ({ checked }: Tokens.Checkbox): string => {
  const cls = checked ? 'md-task-box md-task-checked' : 'md-task-box';
  const aria = checked ? 'true' : 'false';
  const label = checked ? 'Completed' : 'Incomplete';
  return `<span class="${cls}" role="checkbox" aria-checked="${aria}" aria-label="${label}"></span> `;
};

marked.use({
  renderer,
  gfm: true,
  breaks: true,
  async: false,
});

/** Converts mentions and hashtags into real links before markdown runs, skipping code blocks and inline code. */
function linkEntities(markdown: string): string {
  const linkProse = (segment: string): string =>
    segment
      .replace(/(^|[\s(])@([a-z0-9_]{3,24})\b/g, '$1[@$2](/@$2)')
      .replace(/(^|[\s(])#([a-z0-9][a-z0-9-]{1,31})\b/g, '$1[#$2](/tag/$2)');

  // Split out fenced code blocks (``` or ~~~) and inline code spans (`...`) so
  // decorators and CSS colour literals inside code are preserved verbatim.
  const parts = markdown.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g);
  return parts.map((part, index) => (index % 2 === 1 ? part : linkProse(part))).join('');
}

/** 15 syntax-highlighted languages — 100% parity with Android `PostSyntaxHighlighter.kt`. */
export const MARKDOWN_HIGHLIGHT_LANGUAGES = [
  'typescript',
  'javascript',
  'php',
  'python',
  'dart',
  'java',
  'kotlin',
  'go',
  'rust',
  'sql',
  'bash',
  'json',
  'xml',
  'css',
  'yaml',
] as const;

/** Markdown to sanitised HTML. Never returns script-bearing output. */
export function renderMarkdown(markdown: string): string {
  const html = marked.parse(linkEntities(markdown), { async: false });
  return purifier().sanitize(typeof html === 'string' ? html : '', {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'input'],
    FORBID_ATTR: ['style', 'onerror', 'onload', 'onclick'],
  });
}

/** Sanitises already-rendered HTML, used when content arrives pre-rendered. */
export function sanitizeHtml(html: string): string {
  return purifier().sanitize(html, { ALLOWED_TAGS, ALLOWED_ATTR, ALLOW_DATA_ATTR: false });
}
