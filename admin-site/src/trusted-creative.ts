/**
 * Trusted-creative rendering for the admin live preview.
 *
 * Billboard HTML and Markdown are staff-authored and stored through the
 * role-gated `admin_billboard_upsert` RPC — that RPC is the trust boundary, not
 * markup filtering. The reader renders this creative raw (styles, scripts, SVG,
 * iframes, arbitrary HTTPS images), so the admin preview must render it the
 * same way or it would misrepresent what will actually ship. Only `<base>` is
 * removed: it would hijack every relative URL inside the creative.
 *
 * Mirrors main-site/src/lib/billboards/billboard-content.ts exactly, so what
 * staff previews here is what readers get there.
 */

/** Strip `<base>` (URL hijacking) and return the creative untouched otherwise. */
export function prepareTrustedBillboardHtml(html: string): string {
  if (typeof document === 'undefined') return html;
  if (!/<base/i.test(html)) return html;
  const template = document.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll('base').forEach((element) => element.remove());
  return template.innerHTML;
}

/** True once this exact script node has been activated (guards re-renders). */
const ACTIVATED_MARK = 'data-bsdc-script-activated';

/**
 * Execute `<script>` nodes inside mounted billboard markup. `innerHTML` (and
 * therefore React's `dangerouslySetInnerHTML`) inserts script nodes inert, so
 * the wrapper re-creates each node — copying its attributes and body — which
 * makes the browser fetch and run it, exactly once per node. Re-running on
 * already-activated nodes is a no-op, so React re-renders never duplicate
 * third-party widget execution.
 */
export function activateBillboardScripts(container: HTMLElement | null): void {
  if (container === null || typeof document === 'undefined') return;
  const scripts = container.querySelectorAll('script');
  for (const original of [...scripts]) {
    if (original.getAttribute(ACTIVATED_MARK) === 'true') continue;
    const replacement = document.createElement('script');
    for (const attribute of [...original.attributes]) {
      replacement.setAttribute(attribute.name, attribute.value);
    }
    replacement.setAttribute(ACTIVATED_MARK, 'true');
    replacement.text = original.text;
    original.replaceWith(replacement);
  }
}
