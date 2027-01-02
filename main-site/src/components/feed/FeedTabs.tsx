import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Tabs, type TabItem } from '@/design-system';
import { useFeed } from '@/hooks/use-feed';
import type { FeedAlgorithm } from '@/lib/feed/ranking';
import { FeedList } from './FeedList';
import { MAX_PAID_ADS_PER_PAGE } from '@/lib/billboards/billboard-policy';

const ALGORITHMS: FeedAlgorithm[] = ['ranked', 'following', 'latest'];

export interface FeedTabsProps {
  /**
   * A visitor who is not signed in has nobody to follow, so "Following" is
   * left out rather than shown as an empty room.
   */
  signedIn?: boolean;
  /** Paid slots available in the feed; a page-level sidebar may reserve one. */
  maxAds?: number | undefined;
}

/** For you / Following / Latest. One query at a time: the active tab's. */
export function FeedTabs({ signedIn = true, maxAds = MAX_PAID_ADS_PER_PAGE }: FeedTabsProps) {
  const { t } = useTranslation();
  const [active, setActive] = useState<FeedAlgorithm>('ranked');
  useEffect(() => {
    if (!signedIn && active === 'following') setActive('ranked');
  }, [signedIn, active]);
  const feed = useFeed(active);
  const algorithms = signedIn ? ALGORITHMS : ALGORITHMS.filter((item) => item !== 'following');

  const list = (
    <FeedList
      feed={feed}
      emptyTitle={t(`feed.empty.${active}.title`)}
      emptyDescription={t(`feed.empty.${active}.description`)}
      maxAds={maxAds}
      resetKey={active}
    />
  );

  const items: TabItem[] = algorithms.map((algorithm) => ({
    id: algorithm,
    label: t(`feed.tabs.${algorithm}`),
    content: list,
  }));

  return (
    <Tabs
      items={items}
      activeId={active}
      onChange={(id) => {
        setActive(id as FeedAlgorithm);
      }}
      label={t('feed.tabsLabel')}
    />
  );
}
