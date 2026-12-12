import { Check, Copy, Image as ImageIcon, RefreshCw, Search } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useGallery } from '@/components/media/use-gallery';
import { Seo } from '@/components/seo/Seo';
import { Badge, Button, Card, SectionHeading, TextField } from '@/design-system';
import { GALLERY_FILTERS, type GalleryFilter } from '@/lib/storage/media-contract';
import { ROUTES } from '@/lib/site';

/**
 * Full-page Media Gallery Studio (`/gallery`) powered by `my_gallery` keyset pagination.
 * Achieves 100% parity with Android `BsdcMediaGalleryStudioScreen.kt`.
 */
export default function GalleryPage() {
  const { i18n } = useTranslation();
  const isBn = i18n.language === 'bn';
  const [purpose, setPurpose] = useState<GalleryFilter>('all');
  const [query, setQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const feed = useGallery({
    enabled: true,
    purpose,
    query,
  });

  const handleCopy = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      toast.success(isBn ? 'ছবির লিঙ্ক কপি হয়েছে' : 'Image link copied');
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      toast.error(isBn ? 'কপি করা যায়নি' : 'Could not copy link');
    }
  };

  return (
    <>
      <Seo
        title={isBn ? 'মিডিয়া গ্যালারি স্টুডিও' : 'Media Gallery Studio'}
        description={
          isBn
            ? 'আপনার আপলোড করা সব ছবি খুঁজুন, ফিল্টার করুন ও পুনরায় ব্যবহার করুন।'
            : 'Browse, filter, and reuse every image you have uploaded to BSDC.'
        }
        path={ROUTES.gallery}
        noindex
      />
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SectionHeading
            title={isBn ? 'মিডিয়া গ্যালারি স্টুডিও' : 'Media Gallery Studio'}
            description={
              isBn
                ? 'কীসেট পেজিনেশন ও রিয়েল-টাইম ব্যবহারের স্ট্যাটাসসহ আপনার ব্যক্তিগত লাইব্রেরি।'
                : 'Your personal media library with keyset pagination, live usage counts, and expiry notices.'
            }
          />
          <Button variant="secondary" size="sm" onClick={() => feed.refresh()}>
            <RefreshCw size={14} aria-hidden="true" />
            {isBn ? 'রিফ্রেশ' : 'Refresh'}
          </Button>
        </div>

        <Card className="space-y-4">
          <div className="relative">
            <Search
              size={16}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <TextField
              label={isBn ? 'গ্যালারি খুঁজুন' : 'Search gallery'}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={
                isBn ? 'অল্ট টেক্সট বা উদ্দেশ্য লিখুন…' : 'Filter by alt text or purpose…'
              }
            />
          </div>

          <div
            className="flex flex-wrap gap-2"
            role="group"
            aria-label={isBn ? 'ফিল্টার' : 'Filter by purpose'}
          >
            {GALLERY_FILTERS.map((filter) => {
              const active = purpose === filter;
              return (
                <button
                  key={filter}
                  type="button"
                  onClick={() => setPurpose(filter)}
                  className={
                    active
                      ? 'rounded-full border border-primary bg-primary px-3 py-1 text-xs font-semibold text-on-primary transition'
                      : 'rounded-full border border-border bg-surface-2 px-3 py-1 text-xs font-medium text-text transition hover:border-primary'
                  }
                >
                  {filter}
                </button>
              );
            })}
          </div>
        </Card>

        {feed.failed ? (
          <Card>
            <p className="text-sm text-danger-text">
              {isBn
                ? 'গ্যালারি লোড করা যায়নি। পুনরায় চেষ্টা করুন।'
                : 'Could not load your gallery. Please try again.'}
            </p>
          </Card>
        ) : feed.loading && feed.items.length === 0 ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div
                key={idx}
                className="h-48 animate-pulse rounded-xl border border-border bg-surface-2"
              />
            ))}
          </div>
        ) : feed.items.length === 0 ? (
          <Card className="flex flex-col items-center gap-2 py-12 text-center">
            <ImageIcon size={32} className="text-muted" aria-hidden="true" />
            <p className="text-sm font-semibold text-text">
              {isBn ? 'কোনো ছবি পাওয়া যায়নি' : 'No images match this filter'}
            </p>
            <p className="text-xs text-muted">
              {isBn
                ? 'পোস্ট, মন্তব্য বা চ্যাটে ছবি আপলোড করলে তা এখানে জমা হবে।'
                : 'Images you upload in posts, comments, or chats will appear here automatically.'}
            </p>
          </Card>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {feed.items.map((item) => (
                <Card key={item.id} className="flex flex-col gap-2 overflow-hidden p-2.5">
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block overflow-hidden rounded-lg border border-border bg-surface-2"
                  >
                    <img
                      src={item.thumbUrl || item.url}
                      alt={item.altText || item.purpose}
                      loading="lazy"
                      className="aspect-[4/3] w-full object-cover transition duration-300 hover:scale-[1.02]"
                    />
                  </a>
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone={item.inUse ? 'green' : 'neutral'}>
                      {item.inUse ? `${item.purpose} (${item.uses})` : item.purpose}
                    </Badge>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        void handleCopy(item.id, item.url);
                      }}
                      aria-label={isBn ? 'লিঙ্ক কপি' : 'Copy link'}
                    >
                      {copiedId === item.id ? <Check size={14} /> : <Copy size={14} />}
                    </Button>
                  </div>
                  <div className="flex items-center justify-between text-2xs text-muted">
                    <span>{Math.max(1, Math.round(item.bytes / 1024))} KB</span>
                    {item.expiresAt ? (
                      <span className="text-warn-text">
                        {isBn ? 'মেয়াদ:' : 'Exp:'} {item.expiresAt.slice(0, 10)}
                      </span>
                    ) : null}
                  </div>
                </Card>
              ))}
            </div>

            {feed.hasMore ? (
              <div className="flex justify-center pt-2">
                <Button
                  variant="secondary"
                  disabled={feed.loadingMore}
                  onClick={() => feed.loadMore()}
                >
                  {feed.loadingMore
                    ? isBn
                      ? 'লোড হচ্ছে…'
                      : 'Loading…'
                    : isBn
                      ? 'আরও ছবি দেখুন'
                      : 'Load more'}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}
