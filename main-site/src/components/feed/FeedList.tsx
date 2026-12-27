import { CheckCircle2, Compass, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { Fragment, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { AdSlot } from '@/components/ads/AdSlot';
import { BillboardSlot } from '@/components/billboards/BillboardSlot';
import { MobileBillboardBanners } from '@/components/billboards/MobileBillboardBanners';
import { PostCard } from '@/components/content/PostCard';
import { Alert, Button, EmptyState, LinkButton, PageSkeleton } from '@/design-system';
import type { UseFeedResult } from '@/hooks/use-feed';
import { useBillboardBreakpoint } from '@/hooks/use-billboard-breakpoint';
import { useTopComments } from '@/hooks/use-top-comments';
import {
  billboardPlacementsForSurface,
  includesBillboardPlacement,
  MAX_PAID_ADS_PER_PAGE,
} from '@/lib/billboards/billboard-policy';
import { billboardPageKey } from '@/lib/billboards/billboard-repository';
import { formatNumber } from '@/lib/format';
import { ROUTES } from '@/lib/site';

export interface FeedListProps {
  feed: UseFeedResult;
  emptyTitle: string;
  emptyDescription: string;
  /** Home reserves one paid slot for its sidebar; other feeds use the full budget. */
  maxAds?: number | undefined;
}

/** Renders a ranked feed with impression tracking and an infinite sentinel. */
export function FeedList({
  feed,
  emptyTitle,
  emptyDescription,
  maxAds = MAX_PAID_ADS_PER_PAGE,
}: FeedListProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'bn';
  const breakpoint = useBillboardBreakpoint();
  const billboardPlacements = billboardPlacementsForSurface('feed', breakpoint);
  const pageKey = billboardPageKey();
  const paidAdLimit = Math.max(0, Math.min(MAX_PAID_ADS_PER_PAGE, Math.floor(maxAds)));
  const sentinel = useRef<HTMLDivElement | null>(null);
  const { loadMore, hasNextPage, isFetchingNextPage } = feed;
  // One request quotes the thread for the whole page of cards; each card
  // reads its own entry from the map.
  const topComments = useTopComments(feed.posts.map((post) => post.id));

  useEffect(() => {
    const node = sentinel.current;
    if (node === null || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [loadMore, hasNextPage, isFetchingNextPage]);

  if (feed.isLoading) {
    return <PageSkeleton label={t('feed.loading')} />;
  }

  if (feed.isError) {
    return (
      <Alert tone="danger" title={t('feed.errorTitle')}>
        <p>{t('feed.errorBody')}</p>
        <Button variant="ghost" size="sm" className="mt-2" onClick={feed.refresh}>
          {t('feed.retry')}
        </Button>
      </Alert>
    );
  }

  // An empty feed is a claim about the community, so it is only made when it
  // is true. These two states are the ones where posts exist and the member's
  // own settings removed them — each says so, and each offers the way back.
  if (feed.posts.length === 0 && feed.emptyReason === 'all-seen') {
    return (
      <EmptyState
        icon={<CheckCircle2 size={22} />}
        title={t('feed.empty.caughtUp.title')}
        description={t('feed.empty.caughtUp.description')}
        action={
          <Button variant="secondary" size="sm" onClick={feed.showSeen}>
            {t('feed.empty.caughtUp.action')}
          </Button>
        }
      />
    );
  }

  if (feed.posts.length === 0 && feed.emptyReason === 'preferences') {
    return (
      <EmptyState
        icon={<SlidersHorizontal size={22} />}
        title={t('feed.empty.filtered.title')}
        description={t('feed.empty.filtered.description')}
        action={
          <LinkButton to={ROUTES.settingsFeed} variant="secondary" size="sm">
            {t('feed.empty.filtered.action')}
          </LinkButton>
        }
      />
    );
  }

  if (feed.posts.length === 0) {
    return (
      <EmptyState icon={<Compass size={22} />} title={emptyTitle} description={emptyDescription} />
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <MobileBillboardBanners
        includePull={includesBillboardPlacement(billboardPlacements, 'mobile_pull')}
        includePopup={includesBillboardPlacement(billboardPlacements, 'mobile_popup')}
        includeSlide={includesBillboardPlacement(billboardPlacements, 'mobile_slide')}
        pageKey={pageKey}
      />
      {feed.newPostCount > 0 ? (
        <div className="sticky top-16 z-20 flex justify-center">
          <Button size="sm" variant="secondary" onClick={feed.refresh}>
            <RefreshCw aria-hidden className="size-4" />
            {t('feed.newPosts', { total: formatNumber(feed.newPostCount, language) })}
          </Button>
        </div>
      ) : null}

      {feed.onlyOwnByPreferences ? (
        <Alert tone="info" title={t('feed.filteredOthersTitle')}>
          <p className="mt-1 text-sm">{t('feed.filteredOthersBody')}</p>
          <div className="mt-2">
            <LinkButton to={ROUTES.settingsFeed} variant="secondary" size="sm">
              {t('feed.empty.filtered.action')}
            </LinkButton>
          </div>
        </Alert>
      ) : null}

      {feed.posts.map((post, index) => {
        const isFirstFeedAd =
          index === 3 ||
          (feed.posts.length > 0 && feed.posts.length <= 3 && index === feed.posts.length - 1);
        const isRecurringFeedAd = index > 3 && (index - 3) % 8 === 0;
        const slotIndex = isFirstFeedAd ? 0 : Math.floor((index - 3) / 8);
        // Three paid placements per feed page; native billboards have their own
        // independent two-slot allocation and never consume the paid auction.
        const showAdAfter = (isFirstFeedAd || isRecurringFeedAd) && slotIndex < paidAdLimit;
        return (
          <Fragment key={post.id}>
            {index === 0 && includesBillboardPlacement(billboardPlacements, 'feed_first') ? (
              <BillboardSlot
                placement="feed_first"
                tags={post.tags}
                slotIndex={0}
                pageKey={pageKey}
                className="mb-2"
              />
            ) : null}
            <div ref={feed.observe(post.id)}>
              {/* The first card is the page's LCP element, so its picture is the one
                  worth telling the browser not to defer. */}
              <PostCard
                post={post}
                priority={index === 0}
                featured={index === 0}
                topComment={topComments.get(post.id) ?? null}
              />
            </div>
            {index === 1 && includesBillboardPlacement(billboardPlacements, 'feed_second') ? (
              <BillboardSlot
                placement="feed_second"
                tags={post.tags}
                slotIndex={0}
                pageKey={pageKey}
                className="my-2"
              />
            ) : null}
            {showAdAfter ? (
              <AdSlot
                placement="feed"
                topic={post.tags[0]}
                topics={post.tags}
                contentLanguage={post.language}
                slotIndex={slotIndex}
                slotContext="feed"
                className="my-1"
              />
            ) : null}
          </Fragment>
        );
      })}

      <div ref={sentinel} aria-hidden className="h-px" />

      {feed.isFetchingNextPage ? (
        <p className="py-4 text-center text-sm text-muted">{t('feed.loadingMore')}</p>
      ) : null}

      {!feed.hasNextPage ? (
        <p className="py-4 text-center text-sm text-muted">{t('feed.end')}</p>
      ) : null}
    </div>
  );
}
