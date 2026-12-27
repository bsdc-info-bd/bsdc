import { ArrowUpRight, BadgeCheck, EyeOff, Info, X } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { MediaImage } from '@/components/media/MediaImage';
import { readableInkOn } from '@/design-system/color';
import { useAdSlot } from '@/hooks/use-ads';
import type { AdFeedbackReason, AdLayout, AdPlacement } from '@/lib/ads/ads-types';
import { cn } from '@/lib/cn';
import { safeExternalUrl } from '@/lib/listings/listing-schema';

export interface AdSlotProps {
  placement: AdPlacement;
  topic?: string | undefined;
  topics?: readonly string[] | undefined;
  city?: string | undefined;
  /** Content language of the enclosing article/post so cross-locale ads still serve. */
  contentLanguage?: 'bn' | 'en' | undefined;
  /** Zero-based slot position on the same screen for automatic creative deduplication. */
  slotIndex?: number | undefined;
  /** Optional diagnostic label (e.g. 'article_inline', 'article_footer', 'marketplace'). */
  slotContext?: string | undefined;
  /** Explicit page/session key; defaults to the current pathname. */
  pageKey?: string | undefined;
  /** Visual preference hint when a cross-placement fallback fills an editorial article slot. */
  variant?: 'default' | 'editorial' | 'compact' | undefined;
  allowFallback?: boolean | undefined;
  className?: string;
}

function validAccent(raw?: string): string | undefined {
  const value = raw?.trim() ?? '';
  return /^#[0-9a-fA-F]{6}$/.test(value) ? value : undefined;
}

function resolveLayout(
  rawLayout: AdLayout | undefined,
  placement: AdPlacement,
  variant: AdSlotProps['variant'],
): AdLayout {
  if (rawLayout) {
    // Preserve explicit layout when it matches, and gracefully adapt cards dropped inside articles.
    if (variant === 'compact') return 'compact';
    if (variant === 'editorial' && placement === 'article' && rawLayout === 'card') {
      return 'inline_article';
    }
    return rawLayout;
  }
  if (variant === 'compact') return 'compact';
  if (placement === 'article' || variant === 'editorial') return 'inline_article';
  return 'card';
}

const FEEDBACK_OPTIONS: ReadonlyArray<{
  reason: AdFeedbackReason;
  en: string;
  bn: string;
}> = [
  { reason: 'not_relevant', en: 'Not relevant to me', bn: 'আমার জন্য প্রাসঙ্গিক নয়' },
  { reason: 'seen_too_often', en: 'Seen this too often', bn: 'বারবার দেখছি' },
  { reason: 'already_bought', en: 'Already purchased / joined', bn: 'ইতিমধ্যেই যুক্ত আছি' },
  { reason: 'inappropriate', en: 'Report inappropriate ad', bn: 'অনুপযুক্ত বিজ্ঞাপন রিপোর্ট' },
];

/**
 * Enterprise sponsored ad unit with adaptive Spatial Emerald 2.0 layouts
 * (`card`, `banner`, `compact`, `native`, `spotlight`, `inline_article`),
 * dual-CTA support, WCAG-measured accent ink, transparency popover, and
 * negative-feedback hide controls wired into the 0207 quality-score ranker.
 */
export function AdSlot({
  placement,
  topic,
  topics,
  city,
  contentLanguage,
  slotIndex,
  slotContext,
  pageKey,
  variant = 'default',
  allowFallback = true,
  className,
}: AdSlotProps) {
  const { t, i18n } = useTranslation();
  const bn = i18n.language === 'bn';
  const [infoOpen, setInfoOpen] = useState(false);
  const { ad, ref, onClick, hideAd } = useAdSlot(placement, {
    topic,
    topics,
    city,
    contentLanguage,
    slotIndex,
    slotContext,
    pageKey,
    allowFallback,
  });

  if (ad === null) return null;
  const href = safeExternalUrl(ad.targetUrl);
  if (href === null || !href.startsWith('https://')) return null;

  const secondaryHref = ad.secondaryCtaUrl ? safeExternalUrl(ad.secondaryCtaUrl) : null;
  const hasSecondaryCta =
    Boolean(ad.secondaryCtaLabel?.trim()) &&
    secondaryHref !== null &&
    secondaryHref.startsWith('https://');

  const layout = resolveLayout(ad.layout, placement, variant);
  const accent = validAccent(ad.accentColor);
  const accentBorderStyle: CSSProperties | undefined = accent ? { borderColor: accent } : undefined;
  const accentBarStyle: CSSProperties | undefined = accent
    ? { backgroundColor: accent }
    : undefined;
  // Choose CTA foreground ink from measured WCAG luminance rather than assuming white.
  const ctaStyle: CSSProperties | undefined = accent
    ? { backgroundColor: accent, color: readableInkOn(accent) }
    : undefined;
  const mediaAlt = ad.imageAlt?.trim() || ad.headline;
  const ctaText = ad.ctaLabel.length > 0 ? ad.ctaLabel : t('ads.defaultCta');
  const hasImage = ad.imageUrl.length > 0;
  const customBadge = ad.badgeLabel?.trim() ?? '';
  const advertiserName = ad.advertiserName?.trim() ?? '';
  const sublabel = ad.sponsoredSublabel?.trim() ?? '';
  const isSpotlight = layout === 'spotlight';
  const isInlineArticle = layout === 'inline_article';

  return (
    <aside
      ref={ref}
      aria-label={t('ads.slotLabel')}
      data-ad-placement={placement}
      data-ad-layout={layout}
      style={accentBorderStyle}
      className={cn(
        'relative overflow-hidden rounded-card border border-border bg-surface-2 p-3.5 transition-all duration-200 hover:shadow-sm',
        layout === 'native' && 'bg-surface shadow-sm',
        isSpotlight &&
          'border-primary/40 bg-gradient-to-br from-surface via-surface-2 to-surface p-4 shadow-md',
        isInlineArticle && 'border-s-4 border-s-primary bg-surface/95 p-4 shadow-sm',
        className,
      )}
    >
      {isSpotlight ? (
        <div
          aria-hidden="true"
          style={accentBarStyle}
          className="absolute inset-x-0 top-0 h-1 bg-primary"
        />
      ) : null}

      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted">
          <span className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-[11px] font-semibold tracking-wider text-muted ring-1 ring-border">
            {t('ads.sponsored')}
          </span>
          {customBadge.length > 0 ? (
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium normal-case text-primary">
              {customBadge}
            </span>
          ) : null}
          {advertiserName.length > 0 ? (
            <span className="inline-flex items-center gap-1 truncate text-xs font-medium normal-case text-text">
              {advertiserName}
              {ad.verifiedAdvertiser ? (
                <BadgeCheck size={13} className="shrink-0 text-primary" aria-hidden="true" />
              ) : null}
            </span>
          ) : null}
          {sublabel.length > 0 ? (
            <span className="hidden truncate text-xs font-normal normal-case text-muted sm:inline">
              · {sublabel}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setInfoOpen((open) => !open)}
            aria-expanded={infoOpen}
            aria-label={bn ? 'এই বিজ্ঞাপন কেন দেখছেন' : 'Why am I seeing this ad'}
            className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted transition hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {infoOpen ? <X size={13} aria-hidden="true" /> : <Info size={13} aria-hidden="true" />}
          </button>
          {hideAd ? (
            <button
              type="button"
              onClick={() => hideAd('hide')}
              aria-label={bn ? 'বিজ্ঞাপন লুকান' : 'Hide this ad'}
              className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted transition hover:bg-surface hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <EyeOff size={13} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      {infoOpen ? (
        <div
          role="region"
          aria-label={bn ? 'বিজ্ঞাপনের তথ্য ও নিয়ন্ত্রণ' : 'Ad transparency and controls'}
          className="mt-2.5 rounded-xl border border-border bg-surface p-3 text-xs text-text shadow-sm"
        >
          <p className="font-semibold">
            {bn ? 'কেন এই বিজ্ঞাপনটি দেখানো হয়েছে' : 'Why you are seeing this ad'}
          </p>
          <p className="mt-1 text-muted">
            {ad.whyShown ??
              (bn
                ? 'বিএসডিসি-তে সক্রিয় একটি অনুমোদিত ক্যাম্পেইন থেকে নির্বাচিত।'
                : 'Selected from active, verified BSDC sponsor inventory for this page.')}
          </p>
          {hideAd ? (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {FEEDBACK_OPTIONS.map((option) => (
                <button
                  key={option.reason}
                  type="button"
                  onClick={() => {
                    setInfoOpen(false);
                    hideAd(option.reason);
                  }}
                  className="rounded-full border border-border bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-text transition hover:border-primary hover:text-primary"
                >
                  {bn ? option.bn : option.en}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer nofollow sponsored"
        onClick={onClick}
        className={cn(
          'group mt-2.5 block rounded-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
          layout === 'compact' && hasImage && 'flex items-center gap-3',
          (layout === 'banner' || isInlineArticle) &&
            hasImage &&
            'flex flex-col gap-3.5 sm:flex-row sm:items-center',
        )}
      >
        {hasImage ? (
          <MediaImage
            src={ad.imageUrl}
            variantSrc={ad.thumbUrl ?? ''}
            alt={mediaAlt}
            slotWidth={
              layout === 'compact'
                ? 80
                : layout === 'banner' || isInlineArticle
                  ? 280
                  : isSpotlight
                    ? 640
                    : 480
            }
            loading="lazy"
            decoding="async"
            className={cn(
              'rounded-card object-cover transition-transform duration-300 group-hover:scale-[1.01]',
              layout === 'compact' && 'h-16 w-16 shrink-0',
              layout === 'banner' && 'h-32 w-full shrink-0 sm:h-28 sm:w-48',
              isInlineArticle && 'h-36 w-full shrink-0 sm:h-32 sm:w-52',
              layout === 'card' && 'mb-2.5 h-36 w-full',
              layout === 'native' && 'mb-3 aspect-video w-full',
              isSpotlight && 'mb-3 aspect-[16/9] max-h-56 w-full',
            )}
          />
        ) : null}
        <div className="min-w-0 flex-1">
          <p
            className={cn(
              'font-semibold leading-snug text-text group-hover:text-primary',
              isSpotlight && 'text-base sm:text-lg',
            )}
          >
            {ad.headline}
          </p>
          {ad.body.length > 0 ? (
            <p
              className={cn(
                'mt-1 text-sm leading-relaxed text-muted',
                layout === 'compact' && 'line-clamp-2',
              )}
            >
              {ad.body}
            </p>
          ) : null}
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <span
              style={ctaStyle}
              className={cn(
                'inline-flex items-center gap-1 text-sm font-semibold transition-opacity group-hover:opacity-90',
                accent
                  ? 'rounded-lg px-3.5 py-1.5 shadow-sm'
                  : isSpotlight || isInlineArticle
                    ? 'rounded-lg bg-primary px-3.5 py-1.5 text-on-primary shadow-sm'
                    : 'text-primary',
              )}
            >
              {ctaText}
              <ArrowUpRight size={14} aria-hidden="true" />
            </span>
          </div>
        </div>
      </a>

      {hasSecondaryCta && secondaryHref ? (
        <div className="mt-2 flex items-center justify-end">
          <a
            href={secondaryHref}
            target="_blank"
            rel="noopener noreferrer nofollow sponsored"
            onClick={onClick}
            className="text-xs font-medium text-muted underline-offset-4 transition hover:text-primary hover:underline"
          >
            {ad.secondaryCtaLabel}
          </a>
        </div>
      ) : null}
    </aside>
  );
}
