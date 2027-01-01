import { ArrowUpRight } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { MediaImage } from '@/components/media/MediaImage';
import { ModuleErrorBoundary } from '@/components/layout/ModuleErrorBoundary';
import { useBillboardSlot } from '@/hooks/use-billboards';
import {
  activateBillboardScripts,
  prepareTrustedBillboardHtml,
} from '@/lib/billboards/billboard-content';
import {
  safeBillboardAccent,
  safeBillboardImage,
  safeBillboardUrl,
  type BillboardPlacement,
  type ServedBillboard,
} from '@/lib/billboards/billboard-types';
import { cn } from '@/lib/cn';

function BillboardMarkdown({ markdown }: { markdown: string }) {
  const [html, setHtml] = useState('');
  useEffect(() => {
    let active = true;
    void import('@/lib/content/markdown')
      .then(({ renderMarkdown }) => {
        if (active) setHtml(prepareTrustedBillboardHtml(renderMarkdown(markdown)));
      })
      .catch(() => {
        if (active) setHtml('');
      });
    return () => {
      active = false;
    };
  }, [markdown]);
  if (!html) return null;
  return <div className="bsdc-markdown text-sm" dangerouslySetInnerHTML={{ __html: html }} />;
}

export interface BillboardSlotProps {
  placement: BillboardPlacement;
  path?: string | undefined;
  tags?: readonly string[] | undefined;
  slotIndex?: number | undefined;
  pageKey?: string | undefined;
  className?: string | undefined;
}

export interface BillboardViewProps {
  billboard: ServedBillboard;
  slotRef: (node: HTMLElement | null) => void;
  onClick: () => void;
  className?: string | undefined;
}

/**
 * Presentational card shared by inline, sheet and slide billboard surfaces.
 *
 * There is deliberately no dismiss control: published billboards and ad
 * campaigns are part of the page, not removable by the reader. Only a modal
 * surface (the mobile bottom sheet) may be closed, and closing it is a
 * presentation action — nothing is suppressed and no dismissal is recorded.
 */
export function BillboardView({ billboard, slotRef, onClick, className }: BillboardViewProps) {
  // Billboard creative is trusted staff-authored markup (see
  // prepareTrustedBillboardHtml): raw HTML, <style>, <svg>, <iframe> and
  // <script> all render. Scripts inserted through innerHTML stay inert, so the
  // dedicated activation wrapper runs them once the markup is in the DOM.
  const trustedBodyRef = useRef<HTMLDivElement | null>(null);
  const trustedHtml = prepareTrustedBillboardHtml(billboard.bodyHtml);
  useEffect(() => {
    activateBillboardScripts(trustedBodyRef.current);
  }, [trustedHtml, billboard.bodyMarkdown]);
  const href = safeBillboardUrl(billboard.ctaUrl);
  const image = safeBillboardImage(billboard.imageUrl);
  const accent = safeBillboardAccent(billboard.accentColor);
  const style: CSSProperties | undefined = accent ? { borderColor: accent } : undefined;
  const badge =
    billboard.badgeLabel === 'Sponsored' || billboard.badgeLabel === 'Announcement'
      ? billboard.badgeLabel
      : billboard.badgeLabel || 'Announcement';

  return (
    <aside
      ref={slotRef}
      aria-label={`${badge} billboard`}
      data-billboard-placement={billboard.placement}
      data-billboard-template={billboard.template}
      style={style}
      className={cn(
        'relative overflow-hidden rounded-lg border border-border bg-surface p-4 text-text',
        className,
      )}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
          {badge}
        </span>
      </div>
      {image && billboard.template !== 'inline' ? (
        <MediaImage
          src={image}
          alt={billboard.imageAlt || badge}
          slotWidth={billboard.template === 'hero' ? 1000 : 640}
          loading="lazy"
          decoding="async"
          className={cn(
            'mb-3 w-full rounded-lg object-cover',
            billboard.template === 'hero' ? 'aspect-[1000/420]' : 'aspect-video',
          )}
        />
      ) : null}
      <div className={cn(billboard.template === 'inline' && 'flex items-start gap-3')}>
        {billboard.template === 'inline' && image ? (
          <MediaImage
            src={image}
            alt=""
            slotWidth={160}
            loading="lazy"
            className="size-20 shrink-0 rounded-lg object-cover"
          />
        ) : null}
        <div className="min-w-0 flex-1">
          {billboard.bodyHtml ? (
            <div
              ref={trustedBodyRef}
              className="billboard-custom-html text-sm"
              dangerouslySetInnerHTML={{ __html: trustedHtml }}
            />
          ) : null}
          {billboard.bodyMarkdown ? <BillboardMarkdown markdown={billboard.bodyMarkdown} /> : null}
          {href ? (
            <a
              href={href}
              target={href.startsWith('/') ? undefined : '_blank'}
              rel={href.startsWith('/') ? undefined : 'nofollow noopener noreferrer'}
              onClick={onClick}
              className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {billboard.ctaLabel || 'Learn more'}
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          ) : null}
        </div>
      </div>
    </aside>
  );
}

/**
 * The evergreen house unit. When delivery genuinely cannot happen — the
 * request failed after retries, or no eligible unit exists for this placement
 * right now — the slot still renders a real billboard instead of collapsing.
 * It is a static house promotion: no network, no impression tracking, and it
 * is never labelled "Sponsored" because it is not one.
 */
function EvergreenBillboard({ className }: { className?: string | undefined }) {
  return (
    <aside
      aria-label="BSDC billboard"
      data-evergreen="true"
      className={cn(
        'relative overflow-hidden rounded-lg border border-border bg-surface p-4 text-text',
        className,
      )}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
          BSDC
        </span>
      </div>
      <p className="text-sm leading-relaxed">
        A fast, open developer network built in Bangladesh for the world: write, ask, share code and
        build your public reputation — free, in Bangla and in English.
      </p>
      <a
        href="/about"
        className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        Discover BSDC
        <ArrowUpRight size={14} aria-hidden="true" />
      </a>
    </aside>
  );
}

/** One native billboard. Paid campaigns continue to use AdSlot exclusively. */
export function BillboardSlot({
  placement,
  path,
  tags,
  slotIndex,
  pageKey,
  className,
}: BillboardSlotProps) {
  const { billboard, evergreen, ref, onClick } = useBillboardSlot(placement, {
    path,
    tags,
    slotIndex,
    pageKey,
  });
  if (billboard) {
    // A creative that throws while rendering (trusted markup included) must
    // never take the host page down: the evergreen house unit stands in.
    return (
      <ModuleErrorBoundary
        moduleName="billboard"
        resetKey={`${billboard.placement}:${billboard.id}`}
        fallback={<EvergreenBillboard className={className} />}
      >
        <BillboardView
          billboard={billboard}
          slotRef={ref}
          onClick={onClick}
          className={className}
        />
      </ModuleErrorBoundary>
    );
  }
  if (evergreen) return <EvergreenBillboard className={className} />;
  return null;
}
