import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AdSlot } from '@/components/ads/AdSlot';
import { BillboardSlot } from '@/components/billboards/BillboardSlot';
import { useBillboardBreakpoint } from '@/hooks/use-billboard-breakpoint';
import {
  billboardPlacementsForSurface,
  includesBillboardPlacement,
} from '@/lib/billboards/billboard-policy';
import { billboardPageKey } from '@/lib/billboards/billboard-repository';
import { isConfigured } from '@/lib/env';
import { getSupabase } from '@/lib/supabase/client';
import { tagPath } from '@/lib/tags/trending';

function Widget({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-[#E5E5E5] bg-[#FFFFFF] p-4" aria-label={title}>
      <h2 className="text-sm font-bold text-[#111111]">{title}</h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function ActiveDiscussionsWidget() {
  const discussions = useQuery({
    queryKey: ['billboard-right-rail', 'discussions'],
    enabled: isConfigured.supabase,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await getSupabase()
        .from('posts')
        .select('id,slug,title,comments_count')
        .gt('comments_count', 0)
        .order('comments_count', { ascending: false })
        .limit(4);
      if (error) throw error;
      return data ?? [];
    },
  });

  return (
    <Widget title="Active Discussions">
      {discussions.data && discussions.data.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {discussions.data.map((post) => (
            <li key={post.id}>
              <Link
                to={`/p/${post.slug}`}
                className="block text-sm font-medium leading-snug hover:text-primary"
              >
                {post.title || 'Untitled discussion'}
              </Link>
              <span className="mt-1 block text-xs text-muted">{post.comments_count} comments</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">Discussions appear here as the community responds.</p>
      )}
    </Widget>
  );
}

export function TrendingGuidesWidget() {
  const guides = useQuery({
    queryKey: ['billboard-right-rail', 'guides'],
    enabled: isConfigured.supabase,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await getSupabase()
        .from('tags')
        .select('slug,label_en,label_bn,posts_count')
        .gt('posts_count', 0)
        .order('posts_count', { ascending: false })
        .limit(5);
      if (error) throw error;
      return data ?? [];
    },
  });

  return (
    <Widget title="Trending Guides">
      {guides.data && guides.data.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {guides.data.map((tag) => (
            <li key={tag.slug}>
              <Link
                to={tagPath(tag.slug)}
                className="flex items-center justify-between gap-2 text-sm hover:text-primary"
              >
                <span>#{tag.label_en || tag.label_bn || tag.slug}</span>
                <span className="text-xs text-muted">{tag.posts_count}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">Guides will trend here.</p>
      )}
    </Widget>
  );
}

/** The 320px reading rail: native house placements, then discovery, then ads. */
export function RightRail() {
  const breakpoint = useBillboardBreakpoint();
  const placements = billboardPlacementsForSurface('feed', breakpoint);
  const pageKey = billboardPageKey();
  // Phones hide the rail completely; billboards present as a modal bottom
  // sheet there instead. Tablet and desktop render the full rail.
  if (breakpoint === 'mobile') return null;
  return (
    <aside
      aria-label="Billboards, active discussions, ads and trending guides"
      className="hidden w-full min-w-0 flex-col gap-4 md:flex md:w-[320px] md:shrink-0"
    >
      <div className="md:sticky md:top-20 md:flex md:max-h-[calc(100dvh-6rem)] md:flex-col md:gap-4 md:overflow-y-auto md:overscroll-contain md:pr-1 md:[&>*]:shrink-0 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border">
        {/* Reader-requested order: the top billboard leads, active discussions
            follow, the second billboard returns, then the ad campaign. */}
        {includesBillboardPlacement(placements, 'sidebar_right_1') ? (
          <BillboardSlot placement="sidebar_right_1" slotIndex={0} pageKey={pageKey} />
        ) : null}
        <ActiveDiscussionsWidget />
        {includesBillboardPlacement(placements, 'sidebar_right_2') ? (
          <BillboardSlot placement="sidebar_right_2" slotIndex={1} pageKey={pageKey} />
        ) : null}
        <AdSlot placement="sidebar" slotIndex={1} slotContext="right_rail" />
        <TrendingGuidesWidget />
      </div>
    </aside>
  );
}
