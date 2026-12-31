/**
 * Cloudflare Pages Function — /api/og
 *
 * Dynamic 1200x630 social preview cards for records that have no uploaded
 * cover image: a branded card carrying the record's own title, a short
 * description, its type badge and the BSDC wordmark. The middleware points
 * `og:image` here whenever `seo_for_path` answers with the generic site
 * image, so a shared post, job or product link previews with its own name
 * instead of the site's.
 *
 * The card is SVG — the one image format an edge function can compose with
 * zero dependencies and zero WASM. Browsers, Slack, Discord and Telegram
 * render it; fetchers that insist on raster fall back to the linked page's
 * static `/og/og-image.png` only when the SVG is refused, which is why the
 * static routes keep pointing at the PNG. Query parameters are length-capped
 * and XML-escaped: anyone can mint a card URL, so nobody can mint markup.
 *
 * Parameters: `title`, `description`, `type` (badge text), `path` (a site
 * path such as `/p/hello-world`; when no title is given the title and
 * description are read from `seo_for_path`).
 */
import { rpc, siteOrigin, type RpcEnv } from '../_rpc';
import { clipText, escapeXmlText } from '../_lib/seo';
import { SITE } from '../../src/lib/site';

const WIDTH = 1200;
const HEIGHT = 630;

interface SeoLookupRow {
  title: string;
  description: string;
}

/** Wraps plain text to at most `perLine` characters per line, hard-capped. */
export function wrapOgText(text: string, perLine: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (current === '') {
      current = word;
    } else if (current.length + 1 + word.length <= perLine) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
    if (lines.length >= maxLines) break;
  }
  if (current !== '' && lines.length < maxLines) lines.push(current);
  return lines
    .slice(0, maxLines)
    .map((line, index, all) =>
      index === all.length - 1 && lines.length >= maxLines && current.length > perLine
        ? clipText(line, perLine)
        : line,
    );
}

export interface OgCardSpec {
  readonly title: string;
  readonly description: string;
  readonly badge: string;
  readonly footer: string;
}

export function renderOgSvg(spec: OgCardSpec): string {
  const titleLines = wrapOgText(clipText(spec.title, 140), 34, 3);
  const descriptionLines = wrapOgText(clipText(spec.description, 220), 62, 3);
  const titleStartY = descriptionLines.length > 0 ? 216 : 268;
  const titleTspans = titleLines
    .map(
      (line, index) =>
        `<text x="80" y="${titleStartY + index * 64}" font-size="54" font-weight="700" fill="#f4fbf7">${escapeXmlText(line)}</text>`,
    )
    .join('\n    ');
  const descriptionStartY = titleStartY + titleLines.length * 64 + 24;
  const descriptionTspans = descriptionLines
    .map(
      (line, index) =>
        `<text x="80" y="${descriptionStartY + index * 36}" font-size="25" fill="#bfe3d0">${escapeXmlText(line)}</text>`,
    )
    .join('\n    ');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${escapeXmlText(clipText(spec.title, 120))}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#14532d"/>
      <stop offset="0.55" stop-color="#1B4332"/>
      <stop offset="1" stop-color="#0b2e21"/>
    </linearGradient>
  </defs>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg)"/>
  <rect x="0" y="0" width="${WIDTH}" height="10" fill="#34d399"/>
  <circle cx="1080" cy="120" r="260" fill="#ffffff" opacity="0.05"/>
  <circle cx="80" cy="610" r="220" fill="#ffffff" opacity="0.04"/>
  <rect x="80" y="64" width="300" height="44" rx="22" fill="#34d399"/>
  <text x="104" y="94" font-size="21" font-weight="700" letter-spacing="2" fill="#06281a">${escapeXmlText(spec.badge.toUpperCase())}</text>
    ${titleTspans}
    ${descriptionTspans}
  <text x="80" y="566" font-size="24" font-weight="600" fill="#e9f7ef">BSDC DEVELOPER COMMUNITY</text>
  <text x="1120" y="566" font-size="22" text-anchor="end" fill="#8fd0ae">${escapeXmlText(spec.footer)}</text>
</svg>
`;
}

function cleanParam(value: string | null, limit: number): string {
  return clipText(value ?? '', limit);
}

export const onRequestGet: PagesFunction<RpcEnv> = async (context) => {
  const origin = siteOrigin(context.env, context.request);
  const url = new URL(context.request.url);
  const path = cleanParam(url.searchParams.get('path'), 300);
  let title = cleanParam(url.searchParams.get('title'), 140);
  let description = cleanParam(url.searchParams.get('description'), 220);
  const type = cleanParam(url.searchParams.get('type'), 32);

  if ((title === '' || description === '') && path.startsWith('/')) {
    const rows = await rpc<SeoLookupRow[]>(context.env, 'seo_for_path', {
      p_path: path.split('?')[0],
    });
    const row = Array.isArray(rows) ? rows[0] : undefined;
    if (row) {
      if (title === '') title = clipText(row.title ?? '', 140);
      if (description === '') description = clipText(row.description ?? '', 220);
    }
  }

  const badge =
    type !== ''
      ? type
      : path.startsWith('/jobs/')
        ? 'Job'
        : path.startsWith('/freelance/')
          ? 'Freelance'
          : path.startsWith('/marketplace/') || path.startsWith('/shop/')
            ? 'Marketplace'
            : path.startsWith('/projects/')
              ? 'Project'
              : path.startsWith('/@')
                ? 'Developer profile'
                : path.startsWith('/learn/')
                  ? 'Course'
                  : path.startsWith('/events/')
                    ? 'Event'
                    : 'BSDC';
  let footer = 'bsdc.info.bd';
  try {
    footer = new URL(origin).hostname;
  } catch {
    // Keep the brand host as the footer when the origin is unconfigured.
  }

  const svg = renderOgSvg({
    title: title === '' ? SITE.name : title,
    description: description === '' ? SITE.tagline.en : description,
    badge,
    footer,
  });

  return new Response(svg, {
    headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      'cache-control': 'public, max-age=3600, s-maxage=86400',
      'x-content-type-options': 'nosniff',
    },
  });
};
