/**
 * Billboard creative is staff-authored trusted markup: the authoring RPC is
 * gated to manager-and-above roles, so the renderer presents exactly what the
 * admin wrote — full HTML5, `<style>`, `<svg>`, `<iframe>` embeds, event
 * handlers and `<script>` blocks — without a sanitising pass. The one thing
 * removed is `<base>`, which would silently rewrite every relative URL on the
 * page. Script nodes do not execute from `innerHTML`, so
 * {@link activateBillboardScripts} is the dedicated execution wrapper the
 * renderer calls after the markup is in the DOM.
 */
export function prepareTrustedBillboardHtml(html: string): string {
  if (typeof document === 'undefined') return html;
  if (!/<[[:space:]]*base/i.test(html) && !/<base/i.test(html)) return html;
  const template = document.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll('base').forEach((element) => element.remove());
  return template.innerHTML;
}

/** True once this exact script node has been activated (guards StrictMode and re-renders). */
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
