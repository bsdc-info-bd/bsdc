import { ArrowLeft, Clock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { MediaImage } from '@/components/media/MediaImage';
import { CommentThread } from '@/components/interactions/CommentThread';
import type { Post } from '@/lib/content/post-repository';
import type { Comment } from '@/lib/interactions/interaction-types';
import { formatAbsoluteDate, formatNumber } from '@/lib/format';
import { profilePath } from '@/lib/site';
import { dataErrorKey } from '@/lib/supabase/errors';
import { Alert, Avatar, Badge, Button, Card, Chip, PageSkeleton } from '@/design-system';

interface CommentPermalinkContentProps {
  post: Post;
  focusedComment: Comment | null;
  commentId: string;
  permalinkIsPending: boolean;
  permalinkError: unknown;
}

/**
 * A comment permalink is a discussion view, not a second copy of the article.
 * It keeps the article's identity and cover for context, then renders only the
 * selected branch. The complete body, poll, gallery, reactions and ads stay on
 * the canonical post URL.
 */
export function CommentPermalinkContent({
  post,
  focusedComment,
  commentId,
  permalinkIsPending,
  permalinkError,
}: CommentPermalinkContentProps) {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'bn';
  const postPath = `/p/${post.slug}`;
  const title = post.title.trim().length > 0 ? post.title : post.excerpt.slice(0, 120);

  return (
    <article className="fab-container py-6 sm:py-10">
      <div className="mx-auto w-full max-w-3xl">
        <Link
          to={postPath}
          className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-text"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          {t('interactions.viewPost')}
        </Link>

        {permalinkError && !focusedComment ? (
          <Alert tone="danger" title={t('interactions.commentsFailed')}>
            <p className="mt-1 text-sm">{t(dataErrorKey(permalinkError))}</p>
          </Alert>
        ) : null}
        {permalinkIsPending && !focusedComment ? (
          <PageSkeleton label={t('common.loading')} />
        ) : null}
        {!permalinkIsPending && !permalinkError && focusedComment === null ? (
          <Alert tone="warning" title={t('interactions.commentNotFound')}>
            <p className="mt-1 text-sm">{t('interactions.commentNotFoundBody')}</p>
          </Alert>
        ) : null}
        {post.status !== 'published' ? (
          <Alert tone="warning" title={t('post.draftNotice')} className="mb-4" />
        ) : null}
        {post.deletedAt !== null ? (
          <Alert tone="warning" title={t('post.inTrashTitle')} className="mb-4">
            <p className="mt-1 text-sm">{t('post.inTrashBody')}</p>
          </Alert>
        ) : null}

        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="green">{t(`compose.kinds.${post.kind}`)}</Badge>
            {post.isSensitive ? <Badge tone="warn">{t('post.sensitive')}</Badge> : null}
            <span className="inline-flex items-center gap-1 text-xs text-muted">
              <Clock size={14} aria-hidden="true" />
              {t('post.readingTime', { minutes: formatNumber(post.readingTime, language) })}
            </span>
          </div>
          <h1 className="mt-3 text-2xl sm:text-3xl">
            <Link to={postPath} className="hover:underline">
              {title}
            </Link>
          </h1>
          {post.author ? (
            <div className="mt-3 flex items-center gap-2">
              <Link to={profilePath(post.author.username, post.author.uid)} className="shrink-0">
                <Avatar src={post.author.avatarUrl} name={post.author.displayName} size="sm" />
              </Link>
              <div className="min-w-0 text-xs text-muted">
                <Link
                  to={profilePath(post.author.username, post.author.uid)}
                  className="block truncate font-semibold text-text hover:underline"
                >
                  {post.author.displayName}
                </Link>
                <span>
                  {formatAbsoluteDate(new Date(post.publishedAt ?? post.createdAt), language)}
                </span>
              </div>
            </div>
          ) : null}
          {post.coverUrl.length > 0 ? (
            <Link to={postPath} className="mt-4 block overflow-hidden rounded-xl">
              <MediaImage
                src={post.coverUrl}
                alt={title}
                slotWidth={960}
                decoding="async"
                className="max-h-80 w-full object-cover"
              />
            </Link>
          ) : null}
          {post.excerpt.length > 0 ? (
            <p className="mt-4 text-sm leading-relaxed text-muted">{post.excerpt}</p>
          ) : null}
          {post.tags.length > 0 ? (
            <ul
              className="mt-4 flex flex-wrap gap-2"
              aria-label={t('tag.directoryTitle', { defaultValue: 'Tags' })}
            >
              {post.tags.map((tag) => (
                <li key={tag}>
                  <Link to={`/tag/${tag}`}>
                    <Chip>#{tag}</Chip>
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="mt-5">
            <Link to={postPath}>
              <Button variant="secondary" size="sm">
                {t('interactions.viewPost')}
              </Button>
            </Link>
          </div>
        </Card>

        <div className="mt-6">
          <CommentThread
            postId={post.id}
            postAuthorUid={post.author?.uid ?? ''}
            isQuestion={post.kind === 'question'}
            allowComments={post.allowComments}
            postSlug={post.slug}
            focusCommentId={commentId}
            focusComment={focusedComment}
          />
        </div>
      </div>
    </article>
  );
}
