import { Clock, Eye, Hash, MessageSquare, MoreVertical, Pin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { VerifiedNameGlyph } from '@/components/badge/VerifiedNameGlyph';
import { Link } from 'react-router-dom';
import { MediaGallery } from '@/components/media/MediaGallery';
import { MediaImage } from '@/components/media/MediaImage';
import { Avatar, Badge, Chip } from '@/design-system';
import { cn } from '@/lib/cn';
import type { Post } from '@/lib/content/post-repository';
import { formatNumber, formatRelativeTime } from '@/lib/format';
import { placementFor } from '@/lib/media/arrangement';
import { toGalleryItems } from '@/lib/media/gallery-items';
import { isRepairableMediaHost } from '@/lib/media/hosts';
import { channelPath, groupPath, profilePath } from '@/lib/site';
import { PinPostDialog } from '@/components/content/PinPostDialog';
import { useAuthStore } from '@/store/auth-store';
import { tagTone } from '@/lib/tags/tag-color';
import type { FeedTopComment } from '@/lib/interactions/interaction-repository';

function safeCoverUrl(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return parsed.toString();
    if (parsed.protocol.startsWith('http') && isRepairableMediaHost(parsed.hostname)) {
      parsed.protocol = 'https:';
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

/**
 * One post, as a reader meets it in the feed.
 *
 * The shape is dev.to's, because it is the shape that survived contact with a
 * developer audience: a small avatar and a name with the date beside it, a title
 * that is the largest type in the card and is the link, tags as `#hashtags` in the
 * accent colour, and the counters as quiet metadata at the bottom. No card inside
 * a card, no shadow on a hover that does not respond, no "read more" on a card
 * that is already a link.
 *
 * Two things it does that the reference does not:
 *
 *   - The picture is fetched at the width the card draws it, so a feed of twenty
 *     cards is not twenty multi-megabyte originals. That is not decoration; it is
 *     the difference between a feed that opens in half a second and one that
 *     opens in six.
 *   - The whole card is not a link. Only the title is, plus the author and the
 *     tags. A card that is one big anchor cannot contain a working avatar link, and
 *     it makes selecting the excerpt text a lottery.
 */
export function PostCard({
  post,
  priority = false,
  featured = false,
  topComment = null,
}: {
  post: Post;
  priority?: boolean;
  /** The lead story gets the full-width 1000:420 cover treatment. */
  featured?: boolean;
  /** The thread's opening comment, quoted under the tags when the feed has one. */
  topComment?: FeedTopComment | null;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'bn';
  const when = post.publishedAt ?? post.createdAt;
  /**
   * A post's pictures, or its cover when it has no pictures yet.
   *
   * `cover_url` was uploaded, stored, preloaded in the home page's `<head>` at
   * `fetchpriority="high"` — and never drawn, because only `media` rows were
   * rendered. So every visit to the feed downloaded a full-size cover that no
   * element displayed, on the same connection the visible pictures were waiting
   * for, and an author who set a cover saw it nowhere. One image, one place.
   */
  const gallery = toGalleryItems(post.media);
  const cover = safeCoverUrl(post.coverUrl);
  const pictures =
    gallery.length > 0
      ? gallery
      : cover.length > 0
        ? [
            {
              id: `cover-${post.id}`,
              url: cover,
              thumbUrl: cover,
              // The title is what the picture illustrates, and a decorative
              // empty alt would make the cover invisible to a screen reader on a
              // card whose only picture it is.
              altText: post.title.trim(),
              width: null,
              height: null,
            },
          ]
        : [];
  // One picture is the card's header and goes first, edge to edge; a set of
  // them is content, and stays in the body where a grid does not fight the
  // title for attention.
  const placement = placementFor(pictures);
  const galleryLabel = t('media.gallery.postImages');

  // Admin-only pin management. The database enforces the role server-side;
  // this gate only keeps the control out of non-admins' hands in the UI.
  const role = useAuthStore((state) => state.claims?.role);
  const isAdmin = role === 'admin' || role === 'owner';
  const [pinMenuOpen, setPinMenuOpen] = useState(false);
  const [pinDialogOpen, setPinDialogOpen] = useState(false);
  const pinMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pinMenuOpen) return;
    function onDocClick(event: MouseEvent) {
      if (!pinMenuRef.current?.contains(event.target as Node)) setPinMenuOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [pinMenuOpen]);

  return (
    <article
      className={cn(
        'group relative rounded-lg border border-[#E5E5E5] bg-[#FFFFFF] transition-colors duration-150 ease-app',
        'hover:border-green-300',
      )}
    >
      {featured && pictures[0] ? (
        <div className="overflow-hidden rounded-t-lg">
          <MediaImage
            src={pictures[0].url}
            alt={pictures[0].altText || post.title}
            slotWidth={1000}
            priority={priority}
            loading={priority ? 'eager' : 'lazy'}
            decoding="async"
            className="aspect-[1000/420] w-full object-cover"
          />
        </div>
      ) : placement === 'header' ? (
        <div className="overflow-hidden rounded-t-card">
          <MediaGallery items={pictures} flush priority={priority} label={galleryLabel} />
        </div>
      ) : null}

      <div className="p-3.5 sm:p-4">
        <div className="flex items-center gap-2">
          {post.author ? (
            <>
              <Link to={profilePath(post.author.username, post.author.uid)} className="shrink-0">
                <Avatar src={post.author.avatarUrl} name={post.author.displayName} size="sm" />
              </Link>
              <div className="min-w-0">
                <Link
                  to={profilePath(post.author.username, post.author.uid)}
                  className="block truncate text-sm font-semibold hover:text-green-700 hover:underline"
                >
                  {post.author.displayName}{' '}
                  <VerifiedNameGlyph
                    verifiedUntil={post.author.verifiedUntil}
                    language={language}
                    className="align-middle"
                  />
                </Link>
                <p className="text-2xs text-muted">
                  {formatRelativeTime(new Date(when), language)}
                </p>
                {isAdmin ? (
                  <div ref={pinMenuRef} className="relative ms-auto shrink-0">
                    <button
                      type="button"
                      aria-label={t('post.managePin', 'Manage pin')}
                      aria-expanded={pinMenuOpen}
                      aria-haspopup="menu"
                      onClick={() => setPinMenuOpen((open) => !open)}
                      className="rounded-full p-1.5 text-muted transition hover:bg-[#F3F4F6] hover:text-green-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-600"
                    >
                      <MoreVertical size={16} aria-hidden="true" />
                    </button>
                    {pinMenuOpen ? (
                      <div
                        role="menu"
                        className="absolute end-0 top-9 z-20 w-52 overflow-hidden rounded-lg border border-[#E5E5E5] bg-white shadow-lg"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          className="flex w-full items-center gap-2 px-3 py-2.5 text-start text-sm hover:bg-green-50"
                          onClick={() => {
                            setPinMenuOpen(false);
                            setPinDialogOpen(true);
                          }}
                        >
                          <Pin size={15} aria-hidden="true" />
                          {post.pinRank
                            ? t('post.managePin', 'Manage pin')
                            : t('post.pinPost', 'Pin post')}
                        </button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
          <Badge tone="neutral" className="ms-auto shrink-0">
            {t(`compose.kinds.${post.kind}`)}
          </Badge>
        </div>

        {/* A post written into a channel says where it was written: the
            channel links to the room, the group links to the group. A feed
            post has no room and shows no line. */}
        {post.channelName !== null && post.groupSlug !== null ? (
          <p className="mt-1.5 flex items-center gap-1 text-xs text-muted">
            <Hash size={12} aria-hidden="true" />
            <Link to={channelPath(post.groupSlug, post.channelSlug ?? '')}>{post.channelName}</Link>
            <span aria-hidden="true">·</span>
            <Link to={groupPath(post.groupSlug)}>{post.groupName ?? post.groupSlug}</Link>
          </p>
        ) : null}

        <div className="mt-3">
          {post.title.length > 0 ? (
            <h2 className="text-xl font-bold leading-snug tracking-tight">
              <Link
                to={`/p/${post.slug}`}
                className="rounded-sm transition-colors duration-150 ease-app hover:text-green-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {post.title}
              </Link>
            </h2>
          ) : null}
          {/* A titleless post still needs a way in, so the excerpt carries the
              link. Only one of the two is ever a link, so a screen reader is not
              read the same sentence twice. */}
          {post.excerpt.length > 0 ? (
            post.title.length > 0 ? (
              <p
                className={
                  featured
                    ? 'mt-1.5 line-clamp-2 text-sm font-bold text-text'
                    : 'mt-1.5 line-clamp-2 text-sm text-muted'
                }
              >
                {post.excerpt}
              </p>
            ) : (
              <Link
                to={`/p/${post.slug}`}
                className={
                  featured
                    ? 'mt-1.5 line-clamp-2 block text-sm font-bold text-text hover:text-text'
                    : 'mt-1.5 line-clamp-2 block text-sm text-muted hover:text-text'
                }
              >
                {post.excerpt}
              </Link>
            )
          ) : null}
        </div>

        {placement === 'body' && !featured ? (
          <MediaGallery
            items={pictures}
            priority={priority}
            label={galleryLabel}
            className="mt-3"
          />
        ) : null}

        {/* Tags below the text, as colourful hashtag chips, which is how a
            developer scans for a subject they care about without reading the
            excerpt. The hue is a pure function of the slug, so the same tag
            wears the same colour everywhere it appears. */}
        {post.tags.length > 0 ? (
          <ul className="mt-3 flex flex-wrap gap-1.5">
            {post.tags.slice(0, 4).map((tag) => (
              <li key={tag}>
                <Link
                  to={`/tag/${tag}`}
                  className={cn(
                    'inline-block rounded-full px-2.5 py-1 text-2xs font-medium leading-none transition-opacity duration-150 ease-app hover:opacity-80',
                    tagTone(tag),
                  )}
                >
                  #{tag}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}

        {/* The thread's opening comment, quoted: the card shows there is a
            conversation without becoming one. Present only when the feed
            supplied it — a page of cards is one request, not one per card. */}
        {topComment ? (
          <div className="mt-3 rounded-lg border border-border bg-surface-2 px-3 py-2.5">
            <p className="text-2xs font-semibold uppercase tracking-wide text-muted">
              {t('post.topComment', { defaultValue: 'Top comment' })}
            </p>
            <div className="mt-1.5 flex items-start gap-2">
              {topComment.authorAvatarUrl.length > 0 ? (
                <img
                  src={topComment.authorAvatarUrl}
                  alt=""
                  className="size-6 shrink-0 rounded-full object-cover"
                  loading="lazy"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="flex size-6 shrink-0 items-center justify-center rounded-full bg-success-soft text-2xs font-bold text-success"
                >
                  {(topComment.authorName || '?').slice(0, 1).toUpperCase()}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-text">{topComment.authorName}</p>
                <p className="mt-0.5 line-clamp-2 text-sm leading-5 text-muted">
                  {topComment.body}
                </p>
              </div>
              <Link
                to={`/p/${post.slug}`}
                className="fab-tap shrink-0 self-center text-2xs font-semibold text-primary hover:underline"
              >
                {t('post.viewThread', { defaultValue: 'View thread' })}
              </Link>
            </div>
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-4 text-2xs text-muted">
          <span className="inline-flex items-center gap-1">
            <Clock size={13} aria-hidden="true" />
            {t('post.readingTime', { minutes: formatNumber(post.readingTime, language) })}
          </span>
          <span className="inline-flex items-center gap-1">
            <Eye size={13} aria-hidden="true" />
            {formatNumber(post.views, language)}
          </span>
          <span className="inline-flex items-center gap-1">
            <MessageSquare size={13} aria-hidden="true" />
            {formatNumber(post.comments, language)}
          </span>
          {post.kind === 'question' ? (
            <Chip>
              <Link to={`/p/${post.slug}`}>{t('feed.answer', { defaultValue: 'Answer it' })}</Link>
            </Chip>
          ) : null}
        </div>
      </div>
      {isAdmin ? (
        <PinPostDialog post={pinDialogOpen ? post : null} onClose={() => setPinDialogOpen(false)} />
      ) : null}
    </article>
  );
}
