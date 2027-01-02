import { CheckCircle2, Compass, Pin, SlidersHorizontal } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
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
import { ROUTES } from '@/lib/site';

export interface FeedListProps {
  feed: UseFeedResult;
  emptyTitle: string;
  emptyDescription: string;
  /** Home reserves one paid slot for its sidebar; other feeds use the full budget. */
  maxAds?: number | undefined;
  /**
   * When this changes the visible window resets to the first page — the
   * algorithm tab owns it, so switching tabs never leaves the reader staring
   * at post forty of a feed they just left.
   */
  resetKey?: string;
}

/** Posts on screen before the first scroll: the first-load budget (0234). */
export const FEED_FIRST_PAGE = 20;
/** Posts revealed per scroll-to-bottom step once the first page is showing. */
export const FEED_REVEAL_STEP = 20;

/** Renders a ranked feed with impression tracking and an infinite sentinel. */
export function FeedList({
  feed,
  emptyTitle,
  emptyDescription,
  maxAds = MAX_PAID_ADS_PER_PAGE,
  resetKey,
}: FeedListProps) {
  const { t } = useTranslation();
  const breakpoint = useBillboardBreakpoint();
  const billboardPlacements = billboardPlacementsForSurface('feed', breakpoint);
  const pageKey = billboardPageKey();
  const paidAdLimit = Math.max(0, Math.min(MAX_PAID_ADS_PER_PAGE, Math.floor(maxAds)));
  const sentinel = useRef<HTMLDivElement | null>(null);
  const { loadMore, hasNextPage, isFetchingNextPage } = feed;
  // The first screenful is 20 posts; scrolling reveals the next 20 from the
  // already-ranked buffer, and only when the buffer runs dry does the
  // sentinel reach the network for the next candidate page (0234). A new
  // tab (resetKey) starts the window over at the first page.
  const [visibleCount, setVisibleCount] = useState(FEED_FIRST_PAGE);
  useEffect(() => {
    setVisibleCount(FEED_FIRST_PAGE);
  }, [resetKey]);
  const visiblePosts = feed.posts.slice(0, visibleCount);
  // One request quotes the thread for the visible page of cards; each card
  // reads its own entry from the map. Buffered-but-hidden posts stay out of
  // the request until they are revealed.
  const topComments = useTopComments(visiblePosts.map((post) => post.id));

  useEffect(() => {
    const node = sentinel.current;
    if (node === null || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        if (visibleCount < feed.posts.length) {
          const next = Math.min(visibleCount + FEED_REVEAL_STEP, feed.posts.length);
          setVisibleCount(next);
          // Nearing the end of the buffer, prefetch the next candidate page
          // so the following reveal never waits on the network.
          if (feed.posts.length - next < FEED_REVEAL_STEP) loadMore();
        } else {
          loadMore();
        }
      },
      { rootMargin: '600px 0px' },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [loadMore, hasNextPage, isFetchingNextPage, visibleCount, feed.posts.length]);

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

      {visiblePosts.map((post, index) => {
        const isFirstFeedAd =
          index === 3 ||
          (visiblePosts.length > 0 &&
            visiblePosts.length <= 3 &&
            index === visiblePosts.length - 1);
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
              {typeof post.pinRank === 'number' ? (
                <p className="mb-1 flex items-center gap-1 text-xs font-semibold text-primary">
                  <Pin aria-hidden className="size-3.5" />
                  {t('feed.pinned', { count: post.pinRank })}
                </p>
              ) : null}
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

      {feed.isFetchingNextPage && visibleCount >= feed.posts.length ? (
        <p className="py-4 text-center text-sm text-muted">{t('feed.loadingMore')}</p>
      ) : null}

      {!feed.hasNextPage && visibleCount >= feed.posts.length ? (
        <p className="py-4 text-center text-sm text-muted">{t('feed.end')}</p>
      ) : null}
    </div>
  );
}
