import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { AdSlot } from '@/components/ads/AdSlot';
import { ActiveDiscussionsWidget } from '@/components/billboards/RightRail';
import { BillboardSlot } from '@/components/billboards/BillboardSlot';
import { MediaImage } from '@/components/media/MediaImage';
import { FollowButton } from '@/components/social/FollowButton';
import { Avatar, Button } from '@/design-system';
import { billboardPageKey } from '@/lib/billboards/billboard-repository';
import { hasCover } from '@/lib/feed/cover-ranking';
import { fetchPostsByAuthor } from '@/lib/content/post-repository';
import { fetchProfile, fetchProfileStats } from '@/lib/profile/profile-service';
import { isConfigured } from '@/lib/env';
import { profilePath, ROUTES } from '@/lib/site';
import { useAuthStore } from '@/store/auth-store';

export interface PostSidebarProps {
  authorUid: string;
  authorName: string;
  authorUsername?: string;
  authorAvatarUrl?: string;
  /** Mobile renders only the summary, immediately before the comment thread. */
  mobile?: boolean;
  /** Shared with the other native slots in this post page session. */
  pageKey?: string | undefined;
}

function ProfileSummary({
  uid,
  name,
  username,
  avatarUrl,
  bio,
  followers,
}: {
  uid: string;
  name: string;
  username: string;
  avatarUrl: string;
  bio: string;
  followers: number;
}) {
  const viewer = useAuthStore((state) => state.user);
  const destination = profilePath(username, uid);
  return (
    <section
      className="rounded-lg border border-[#E5E5E5] bg-[#FFFFFF] p-4"
      aria-label="Author profile"
    >
      <div className="flex items-center gap-3">
        <Link to={destination} className="shrink-0" aria-label={`View ${name}'s profile`}>
          <Avatar src={avatarUrl} name={name} size="lg" />
        </Link>
        <div className="min-w-0">
          <Link to={destination} className="block truncate font-bold hover:text-primary">
            {name}
          </Link>
          <p className="truncate text-xs text-muted">@{username || uid}</p>
          <p className="mt-1 text-xs text-muted">{followers} followers</p>
        </div>
      </div>
      {bio ? <p className="mt-3 line-clamp-3 text-sm text-muted">{bio}</p> : null}
      <div className="mt-4 [&>a]:block [&>button]:w-full">
        {viewer ? (
          <FollowButton uid={uid} displayName={name} size="md" />
        ) : (
          <Link to={ROUTES.login}>
            <Button variant="primary" className="w-full">
              Follow {name}
            </Button>
          </Link>
        )}
      </div>
    </section>
  );
}

/** Author context and the three independently controlled placement types. */
export function PostSidebar({
  authorUid,
  authorName,
  authorUsername = '',
  authorAvatarUrl = '',
  mobile = false,
  pageKey,
}: PostSidebarProps) {
  const resolvedPageKey = pageKey ?? billboardPageKey();
  const profile = useQuery({
    queryKey: ['post-sidebar-profile', authorUid],
    queryFn: () => fetchProfile(authorUid),
    enabled: isConfigured.supabase && authorUid.length > 0,
    staleTime: 60_000,
  });
  const stats = useQuery({
    queryKey: ['post-sidebar-stats', authorUid],
    queryFn: () => fetchProfileStats(authorUid),
    enabled: isConfigured.supabase && authorUid.length > 0,
    staleTime: 60_000,
  });
  const posts = useQuery({
    queryKey: ['post-sidebar-posts', authorUid],
    queryFn: () => fetchPostsByAuthor(authorUid, { limit: 6 }),
    enabled: !mobile && isConfigured.supabase && authorUid.length > 0,
    staleTime: 60_000,
  });

  const related = [...(posts.data ?? [])]
    .sort((a, b) => Number(hasCover(b)) - Number(hasCover(a)))
    .slice(0, 5);
  const name = profile.data?.displayName || authorName;
  const username = profile.data?.username || authorUsername;
  const avatar = profile.data?.avatarUrl || authorAvatarUrl;

  return (
    <aside
      className={mobile ? 'flex flex-col gap-4' : 'flex w-full flex-col gap-4 xl:w-[320px]'}
      aria-label="Post author sidebar"
    >
      <ProfileSummary
        uid={authorUid}
        name={name}
        username={username}
        avatarUrl={avatar}
        bio={profile.data?.bio ?? ''}
        followers={stats.data?.followers ?? 0}
      />
      {mobile ? null : (
        <>
          <section
            className="rounded-lg border border-[#E5E5E5] bg-[#FFFFFF] p-4"
            aria-label={`More from ${name}`}
          >
            <h2 className="text-sm font-bold">More from {name}</h2>
            <div className="mt-3 flex flex-col gap-3">
              {related.map((post, index) => {
                const cover = post.coverUrl || post.media[0]?.url || '';
                return (
                  <article
                    key={post.id}
                    className={index === 0 ? 'border-b border-[#E5E5E5] pb-3' : ''}
                  >
                    <Link to={`/p/${post.slug}`} className="block">
                      {index === 0 && cover ? (
                        <MediaImage
                          src={cover}
                          alt={post.title || 'Post cover'}
                          slotWidth={640}
                          className="mb-2 aspect-[1000/420] w-full rounded-lg object-cover"
                        />
                      ) : null}
                      <h3 className="text-sm font-semibold leading-snug hover:text-primary">
                        {post.title || post.excerpt || 'Untitled post'}
                      </h3>
                      {post.excerpt ? (
                        <p className="mt-1 line-clamp-2 text-xs text-muted">{post.excerpt}</p>
                      ) : null}
                    </Link>
                  </article>
                );
              })}
            </div>
          </section>
          <BillboardSlot placement="sidebar_right_1" slotIndex={0} pageKey={resolvedPageKey} />
          <AdSlot placement="sidebar" slotIndex={0} slotContext="post_author_sidebar" />
          <ActiveDiscussionsWidget />
        </>
      )}
    </aside>
  );
}
