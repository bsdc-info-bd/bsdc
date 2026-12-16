/**
 * Types for the build script. The script itself is plain JavaScript because
 * it runs with bare node before anything is compiled; this declaration is
 * what lets the test suite hold it to the same assertions as the engine.
 */
export interface PrerenderRoute {
  readonly path: string;
  readonly title: string;
  readonly description: string;
  readonly changefreq: string;
  readonly priority: number;
  readonly heading: string;
  readonly summary: string;
  readonly type: string;
  /** Paragraphs from the page's own copy, shown before the script runs. */
  readonly opening?: readonly string[] | undefined;
  /** A first-screen callout that is part of the route's actual visual order. */
  readonly callout?: { readonly title: string; readonly body: string } | undefined;
  /** The hero block the page opens with, when it is not a plain heading. */
  readonly hero?:
    | {
        readonly shape: string;
        readonly eyebrow?: string | undefined;
        readonly title: string;
        readonly description: string;
        /** A page whose first screen is a tool: the pane's label and its starter contents. */
        readonly snippet?: {
          readonly label: string;
          readonly code: string;
        };
      }
    | undefined;
}

export interface PrerenderAssetRoute {
  readonly component: string;
}

export interface PrerenderAssetChunk {
  readonly file?: string | undefined;
  readonly css?: readonly (string | undefined)[] | undefined;
  readonly imports?: readonly string[] | undefined;
}

export function modulePreloadHrefs(
  route: PrerenderAssetRoute,
  manifest: Readonly<Record<string, PrerenderAssetChunk | undefined>>,
  seen?: Set<string>,
): string[];
export function escapeHtml(value: string): string;
export function escapeXml(value: string): string;
export function absoluteUrl(path: string, origin?: string): string;
/** The CI commit sha the build was stamped with, or `dev` without one. */
export function buildStamp(): string;
export function renderHead(route: PrerenderRoute, origin?: string): string;
export function renderJsonLd(route: PrerenderRoute, origin?: string): string;
export function renderShell(route: PrerenderRoute, routes: readonly PrerenderRoute[]): string;
export function stripTemplateHead(template: string): string;
export function renderPage(
  template: string,
  route: PrerenderRoute,
  routes: readonly PrerenderRoute[],
  origin?: string,
): string;
export function renderSitemap(routes: readonly PrerenderRoute[], origin?: string): string;
export function renderRobots(disallow: readonly string[], origin?: string): string;
