import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';

export interface MarkdownViewProps {
  markdown: string;
  className?: string;
  /** Highlighting is skipped for short previews to keep typing responsive. */
  highlight?: boolean;
}

let highlighter: Promise<(element: HTMLElement) => void> | null = null;

/** Loads highlight.js once, with only the 15 languages BSDC supports. */
async function getHighlighter(): Promise<(element: HTMLElement) => void> {
  if (!highlighter) {
    highlighter = (async () => {
      const [{ default: hljs }, { MARKDOWN_HIGHLIGHT_LANGUAGES }] = await Promise.all([
        import('highlight.js/lib/core'),
        import('@/lib/content/markdown'),
      ]);
      const modules = await Promise.all([
        import('highlight.js/lib/languages/typescript'),
        import('highlight.js/lib/languages/javascript'),
        import('highlight.js/lib/languages/php'),
        import('highlight.js/lib/languages/python'),
        import('highlight.js/lib/languages/dart'),
        import('highlight.js/lib/languages/java'),
        import('highlight.js/lib/languages/kotlin'),
        import('highlight.js/lib/languages/go'),
        import('highlight.js/lib/languages/rust'),
        import('highlight.js/lib/languages/sql'),
        import('highlight.js/lib/languages/bash'),
        import('highlight.js/lib/languages/json'),
        import('highlight.js/lib/languages/xml'),
        import('highlight.js/lib/languages/css'),
        import('highlight.js/lib/languages/yaml'),
      ]);
      modules.forEach((module, index) => {
        const name = MARKDOWN_HIGHLIGHT_LANGUAGES[index];
        if (name) hljs.registerLanguage(name, module.default);
      });
      return (element: HTMLElement) => {
        element.querySelectorAll<HTMLElement>('pre code').forEach((block) => {
          hljs.highlightElement(block);
        });
      };
    })();
  }
  return highlighter;
}

/**
 * Enhances sanitised `<pre class="bsdc-code">` blocks with a language pill,
 * line-numbers toggle, and one-tap Copy button using safe DOM APIs (no HTML strings).
 */
function enhanceCodeBlocks(root: HTMLElement): void {
  root.querySelectorAll<HTMLPreElement>('pre.bsdc-code').forEach((pre) => {
    if (pre.parentElement?.classList.contains('md-code-frame')) return;
    const code = pre.querySelector('code');
    if (!code) return;

    const rawText = code.textContent ?? '';
    const langMatch = /language-([a-z0-9+#-]+)/i.exec(code.className);
    const langLabel = (langMatch?.[1] ?? 'code').toUpperCase();

    const wrapper = document.createElement('div');
    wrapper.className = 'md-code-frame';

    const bar = document.createElement('div');
    bar.className = 'md-code-toolbar';

    const badge = document.createElement('span');
    badge.className = 'md-code-lang';
    badge.textContent = langLabel;
    bar.appendChild(badge);

    const actions = document.createElement('div');
    actions.className = 'md-code-actions';

    const linesBtn = document.createElement('button');
    linesBtn.type = 'button';
    linesBtn.className = 'md-code-btn';
    linesBtn.textContent = '#';
    linesBtn.title = 'Toggle line numbers';
    linesBtn.setAttribute('aria-pressed', 'false');
    linesBtn.addEventListener('click', () => {
      const next = !wrapper.classList.contains('md-code-numbered');
      wrapper.classList.toggle('md-code-numbered', next);
      linesBtn.setAttribute('aria-pressed', next ? 'true' : 'false');
      const gutter = wrapper.querySelector<HTMLElement>('.md-code-gutter');
      if (next && !gutter) {
        const lineCount = Math.max(1, rawText.replace(/\n$/, '').split('\n').length);
        const el = document.createElement('span');
        el.className = 'md-code-gutter';
        el.setAttribute('aria-hidden', 'true');
        el.textContent = Array.from({ length: lineCount }, (_, i) => String(i + 1)).join('\n');
        pre.prepend(el);
      } else if (!next && gutter) {
        gutter.remove();
      }
    });
    actions.appendChild(linesBtn);

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'md-code-btn';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', () => {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(rawText).then(
          () => {
            copyBtn.textContent = 'Copied';
            setTimeout(() => {
              copyBtn.textContent = 'Copy';
            }, 1800);
          },
          () => undefined,
        );
      }
    });
    actions.appendChild(copyBtn);

    bar.appendChild(actions);
    pre.parentNode?.insertBefore(wrapper, pre);
    wrapper.appendChild(bar);
    wrapper.appendChild(pre);
  });
}

/**
 * Renders member markdown. The HTML always comes from `renderMarkdown`,
 * which sanitises it, so this is the only safe way to display contributions.
 */
export function MarkdownView({ markdown, className, highlight = true }: MarkdownViewProps) {
  const [html, setHtml] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    void import('@/lib/content/markdown')
      .then(({ renderMarkdown }) => {
        if (active) setHtml(renderMarkdown(markdown));
      })
      .catch(() => {
        if (active) setHtml('');
      });
    return () => {
      active = false;
    };
  }, [markdown]);

  useEffect(() => {
    if (html.length === 0) return;
    const element = containerRef.current;
    if (!element) return;
    enhanceCodeBlocks(element);
    if (!highlight) return;
    let active = true;
    void getHighlighter()
      .then((run) => {
        if (active) run(element);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [html, highlight]);

  return (
    <div
      ref={containerRef}
      className={cn('bsdc-markdown', className)}
      // Sanitised by lib/content/markdown.ts — see that module for the policy.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
