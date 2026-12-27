import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Clock, Eye, MessageSquare, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { VerifiedNameGlyph } from '@/components/badge/VerifiedNameGlyph';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AdSlot } from '@/components/ads/AdSlot';
import { PostSidebar } from '@/components/billboards/PostSidebar';
import { BillboardSlot } from '@/components/billboards/BillboardSlot';
import { MobileBillboardBanners } from '@/components/billboards/MobileBillboardBanners';
import { useBillboardBreakpoint } from '@/hooks/use-billboard-breakpoint';
import {
  billboardPlacementsForSurface,
  includesBillboardPlacement,
} from '@/lib/billboards/billboard-policy';
import { billboardPageKey } from '@/lib/billboards/billboard-repository';

/**
 * Finds a safe blank-line paragraph break roughly 42% through an article body
 * (never splitting inside fenced code blocks) so an editorial in-article ad
 * renders naturally mid-read without breaking markdown syntax.
 */
function findInlineAdSplit(body: string, kind: string): number {
  if (body.length < 480) return -1;
  if (body.length < 900 && kind !== 'article') return -1;
  const target = Math.floor(body.length * 0.42);
  let inFence = false;
  let cursor = 0;
  let best = -1;
  const lines = body.split('\n');
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    cursor += line.length + 1;
    if (!inFence && line.trim() === '' && cursor >= 240 && cursor <= body.length - 200) {
      if (best === -1 || Math.abs(cursor - target) < Math.abs(best - target)) {
        best = cursor;
      }
    }
  }
  return best;
}
import { MediaImage } from '@/components/media/MediaImage';
import { MarkdownView } from '@/components/content/MarkdownView';
import { CommentThread } from '@/components/interactions/CommentThread';
import { CommentPermalinkContent } from '@/components/interactions/CommentPermalinkContent';
import { isCommentVisibleForPermalink } from '@/lib/interactions/interaction-types';
import { MediaGallery } from '@/components/media/MediaGallery';
import { toGalleryItems } from '@/lib/media/gallery-items';
import { ReactionBar } from '@/components/interactions/ReactionBar';
import { Seo } from '@/components/seo/Seo';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  Modal,
  PageSkeleton,
  ProgressBar,
} from '@/design-system';
import { isConfigured } from '@/lib/env';
import { formatAbsoluteDate, formatNumber } from '@/lib/format';
import { buildCommentJsonLd, buildPostJsonLd } from '@/lib/seo/post-schema';
import { profilePath, ROUTES } from '@/lib/site';
import { dataErrorKey } from '@/lib/supabase/errors';
import { toast } from 'sonner';
import { useAuthStore } from '@/store/auth-store';

export default function PostPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'bn';
  const params = useParams();
  const slug = (params['slug'] ?? '').toLowerCase();
  const commentId = (params['commentId'] ?? '').toLowerCase();
  const isCommentPermalink = commentId.length > 0;
  const user = useAuthStore((state) => state.user);
  const breakpoint = useBillboardBreakpoint();
  const billboardPlacements = billboardPlacementsForSurface('post', breakpoint);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const { data, isPending, isError, error } = useQuery({
    queryKey: ['post', user?.uid ?? 'anon', slug],
    queryFn: async () => {
      const { fetchPostBySlug } = await import('@/lib/content/post-repository');
      return fetchPostBySlug(slug);
    },
    enabled: slug.length > 0 && isConfigured.supabase,
    staleTime: 30_000,
  });

  const postId = data?.id ?? '';

  const trashPost = useMutation({
    mutationFn: async () => {
      const { deletePost } = await import('@/lib/content/post-repository');
      return deletePost(postId);
    },
    onSuccess: () => {
      setConfirmingDelete(false);
      toast.success(t('post.movedToTrash'));
      void queryClient.invalidateQueries({ queryKey: ['post', user?.uid ?? 'anon', slug] });
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
      void navigate(ROUTES.trash);
    },
    onError: (error) => {
      toast.error(t(dataErrorKey(error)));
    },
  });

  const erasePost = useMutation({
    mutationFn: async () => {
      const { deletePostForever } = await import('@/lib/content/post-repository');
      return deletePostForever(postId);
    },
    onSuccess: () => {
      setConfirmingDelete(false);
      toast.success(t('post.deletedForever'));
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
      void navigate(ROUTES.home);
    },
    onError: (error) => {
      toast.error(t(dataErrorKey(error)));
    },
  });

  const restoreThisPost = useMutation({
    mutationFn: async () => {
      const { restorePost } = await import('@/lib/content/post-repository');
      return restorePost(postId);
    },
    onSuccess: () => {
      toast.success(t('trash.restored'));
      void queryClient.invalidateQueries({ queryKey: ['post', user?.uid ?? 'anon', slug] });
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
    },
    onError: (error) => {
      toast.error(t(dataErrorKey(error)));
    },
  });

  const { data: myVote } = useQuery({
    queryKey: ['poll-vote', postId, user?.uid ?? ''],
    queryFn: async () => {
      const { fetchMyPollVote } = await import('@/lib/content/post-repository');
      return fetchMyPollVote(postId, user?.uid ?? '');
    },
    enabled: postId.length > 0 && Boolean(user) && (data?.poll.length ?? 0) > 0,
  });

  // The thread and the permalink resolver share this query.  CommentThread
  // uses the same key, so React Query deduplicates the request while the page
  // can still resolve the requested row for its title and metadata.
  const { data: postComments, isPending: commentsPending } = useQuery({
    queryKey: ['comments', postId, user?.uid ?? null],
    queryFn: async () => {
      const { fetchComments } = await import('@/lib/interactions/interaction-repository');
      return fetchComments(postId, user?.uid ?? null);
    },
    enabled: postId.length > 0 && isConfigured.supabase,
    staleTime: 20_000,
  });

  // A permalink is resolved by id, not by the first 500 rows of the thread.
  // The thread query remains a fallback for clients that already have it cached.
  const {
    data: permalinkComment,
    isPending: permalinkPending,
    error: permalinkError,
  } = useQuery({
    queryKey: ['comment-permalink', postId, commentId, user?.uid ?? null],
    queryFn: async () => {
      const { fetchCommentById } = await import('@/lib/interactions/interaction-repository');
      return fetchCommentById(postId, commentId, user?.uid ?? null);
    },
    enabled: postId.length > 0 && commentId.length > 0 && isConfigured.supabase,
    staleTime: 20_000,
  });

  const vote = useMutation({
    mutationFn: async (optionId: string) => {
      const { castPollVote } = await import('@/lib/content/post-repository');
      await castPollVote(postId, optionId);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['post', user?.uid ?? 'anon', slug] });
      await queryClient.invalidateQueries({ queryKey: ['poll-vote', postId] });
    },
  });

  // One view per mount, fire and forget: a reader is never blocked by it.
  useEffect(() => {
    if (postId.length === 0) return;
    void import('@/lib/content/post-repository')
      .then(({ registerPostView }) => registerPostView(postId))
      .catch(() => undefined);
  }, [postId]);

  if (!isConfigured.supabase) {
    return (
      <>
        <Seo
          title={`${t('post.notFoundTitle')} — ${t('common.brand')}`}
          description={t('post.metaFallback')}
          path={slug ? `/p/${slug}` : '/'}
          noindex
        />
        <div className="fab-container py-10">
          <Alert tone="danger" title={t('data.errors.notConfigured')} />
        </div>
      </>
    );
  }

  if (isPending) return <PageSkeleton label={t('common.loading')} />;

  if (isError) {
    return (
      <>
        <Seo
          title={`${t('post.notFoundTitle')} — ${t('common.brand')}`}
          description={t('post.metaFallback')}
          path={slug ? `/p/${slug}` : '/'}
          noindex
        />
        <div className="fab-container py-10">
          <Alert tone="danger" title={t(dataErrorKey(error))} />
        </div>
      </>
    );
  }

  if (!data) {
    return (
      <>
        <Seo
          title={`${t('post.notFoundTitle')} — ${t('common.brand')}`}
          description={t('post.notFoundBody')}
          path={slug ? `/p/${slug}` : '/'}
          noindex
        />
        <div className="fab-container py-10">
          <EmptyState
            icon={<MessageSquare size={32} />}
            title={t('post.notFoundTitle')}
            description={t('post.notFoundBody')}
            action={
              <Link to="/">
                <Button variant="secondary">{t('common.backHome')}</Button>
              </Link>
            }
          />
        </div>
      </>
    );
  }

  const post = data;
  const isAuthor = user?.uid === post.author?.uid;
  const threadedPermalinkComment = postComments?.find(
    (comment) => comment.id === commentId && isCommentVisibleForPermalink(comment),
  );
  const focusedComment = isCommentPermalink
    ? ([permalinkComment, threadedPermalinkComment].find(
        (comment): comment is NonNullable<typeof comment> =>
          comment !== null && comment !== undefined && isCommentVisibleForPermalink(comment),
      ) ?? null)
    : null;
  const permalinkIsPending = isCommentPermalink && (permalinkPending || commentsPending);
  const postPath = `/p/${post.slug}`;
  const pageKey = billboardPageKey(postPath);
  const commentPath = isCommentPermalink ? `${postPath}/comments/${commentId}` : postPath;
  const authorSidebarIsDesktop = breakpoint === 'desktop' || breakpoint === 'wide';

  const published = post.publishedAt ?? post.createdAt;
  const totalVotes = post.poll.reduce((sum, option) => sum + option.votes, 0);
  const seoImage =
    post.coverUrl.length > 0
      ? post.coverUrl
      : post.media.length > 0
        ? (post.media[0]?.url ?? '')
        : '';

  const isNoindex =
    post.visibility !== 'public' ||
    post.status !== 'published' ||
    post.deletedAt !== null ||
    (isCommentPermalink && (permalinkIsPending || focusedComment === null));

  return (
    <>
      <Seo
        title={
          focusedComment
            ? t('interactions.commentOnPost', {
                title: post.title.length > 0 ? post.title : post.excerpt.slice(0, 60),
              })
            : `${post.title.length > 0 ? post.title : post.excerpt.slice(0, 60)} — ${t('common.brand')}`
        }
        description={
          focusedComment?.body.trim() ||
          (post.excerpt.length > 0 ? post.excerpt : t('post.metaFallback'))
        }
        path={commentPath}
        feedPath="/rss.xml"
        type="article"
        {...(seoImage.length > 0 ? { image: seoImage } : {})}
        noindex={isNoindex}
        jsonLd={
          isNoindex
            ? []
            : isCommentPermalink && focusedComment
              ? [buildCommentJsonLd(post, focusedComment)]
              : [buildPostJsonLd(post, postComments ?? [])]
        }
      />

      {isCommentPermalink ? (
        <CommentPermalinkContent
          post={post}
          focusedComment={focusedComment}
          commentId={commentId}
          permalinkIsPending={permalinkIsPending}
          permalinkError={permalinkError}
        />
      ) : (
        <article className="fab-container py-6 sm:py-10">
          <div className="mx-auto grid w-full max-w-[1200px] gap-6 lg:grid-cols-[minmax(0,700px)_320px]">
            <div className="min-w-0 max-w-[700px]">
              <MobileBillboardBanners path={postPath} tags={post.tags} pageKey={pageKey} />
              {post.status !== 'published' ? (
                <Alert tone="warning" title={t('post.draftNotice')} className="mb-4" />
              ) : null}

              {post.deletedAt !== null ? (
                <Alert tone="warning" title={t('post.inTrashTitle')} className="mb-4">
                  <p className="mt-1 text-sm">{t('post.inTrashBody')}</p>
                  <div className="mt-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={restoreThisPost.isPending}
                      onClick={() => {
                        restoreThisPost.mutate();
                      }}
                    >
                      {t('trash.restore')}
                    </Button>
                  </div>
                </Alert>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="green">{t(`compose.kinds.${post.kind}`)}</Badge>
                {post.isSensitive ? <Badge tone="warn">{t('post.sensitive')}</Badge> : null}
                <span className="inline-flex items-center gap-1 text-xs text-muted">
                  <Clock size={14} aria-hidden="true" />
                  {t('post.readingTime', { minutes: formatNumber(post.readingTime, language) })}
                </span>
                <span className="inline-flex items-center gap-1 text-xs text-muted">
                  <Eye size={14} aria-hidden="true" />
                  {formatNumber(post.views, language)}
                </span>
              </div>

              {post.title.length > 0 ? <h1 className="mt-3 text-3xl">{post.title}</h1> : null}

              {post.author ? (
                <div className="mt-4 flex items-center gap-3">
                  <Link
                    to={profilePath(post.author.username, post.author.uid)}
                    className="shrink-0"
                  >
                    <Avatar src={post.author.avatarUrl} name={post.author.displayName} size="md" />
                  </Link>
                  <div className="min-w-0">
                    <Link
                      to={profilePath(post.author.username, post.author.uid)}
                      className="fab-truncate block font-semibold hover:underline"
                    >
                      {post.author.displayName}{' '}
                      <VerifiedNameGlyph
                        verifiedUntil={post.author.verifiedUntil}
                        language={language}
                        className="align-middle"
                      />
                    </Link>
                    <p className="text-xs text-muted">
                      {formatAbsoluteDate(new Date(published), language)}
                      {post.editedAt ? ` · ${t('post.edited')}` : ''}
                    </p>
                  </div>
                  {isAuthor ? (
                    <div className="ms-auto flex shrink-0 flex-wrap items-center gap-2">
                      <Link to={`/compose/${post.id}`}>
                        <Button variant="secondary" size="sm" iconStart={<Pencil size={16} />}>
                          {t('post.edit')}
                        </Button>
                      </Link>
                      <Button
                        variant="ghost"
                        size="sm"
                        iconStart={<Trash2 size={16} />}
                        onClick={() => {
                          setConfirmingDelete(true);
                        }}
                      >
                        {t('post.delete')}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {post.coverUrl.length > 0 ? (
                // The post's own picture, drawn by the same element as every other
                // picture on the platform. A plain `<img>` here meant the one image
                // a reader came for had no retry, no verification that the bytes it
                // painted were a picture, no designed empty state, and no route
                // through the edge when the host refused it — while a 48px avatar
                // beside it had all four.
                <MediaImage
                  src={post.coverUrl}
                  alt={post.title}
                  slotWidth={960}
                  priority
                  decoding="async"
                  className="mt-5 w-full rounded-card object-cover"
                />
              ) : null}

              {post.body.length > 0
                ? (() => {
                    const articleTopics = [
                      ...post.tags,
                      post.kind,
                      ...(post.codeLanguage ? [post.codeLanguage] : []),
                    ];
                    const splitIndex = findInlineAdSplit(post.body, post.kind);
                    if (splitIndex > 0) {
                      return (
                        <>
                          <MarkdownView
                            markdown={post.body.slice(0, splitIndex)}
                            className="mt-5"
                          />
                          <AdSlot
                            placement="article"
                            topic={post.tags[0]}
                            topics={articleTopics}
                            contentLanguage={post.language}
                            slotIndex={0}
                            slotContext="post_article"
                            variant="editorial"
                            className="my-6"
                          />
                          <MarkdownView markdown={post.body.slice(splitIndex)} className="mt-4" />
                        </>
                      );
                    }
                    return <MarkdownView markdown={post.body} className="mt-5" />;
                  })()
                : null}

              {post.kind === 'snippet' && post.code.length > 0 ? (
                <MarkdownView
                  className="mt-5"
                  markdown={`\`\`\`${post.codeLanguage}\n${post.code}\n\`\`\``}
                />
              ) : null}

              {post.media.length > 0 ? (
                <MediaGallery
                  items={toGalleryItems(post.media)}
                  label={t('media.gallery.postImages')}
                  priority
                  className="mt-5"
                />
              ) : null}

              {post.poll.length > 0 ? (
                <Card className="mt-5">
                  <h2 className="text-lg font-semibold">{t('post.pollTitle')}</h2>
                  <ul className="mt-3 grid gap-3">
                    {post.poll.map((option) => {
                      const share =
                        totalVotes > 0 ? Math.round((option.votes / totalVotes) * 100) : 0;
                      const chosen = myVote === option.id;
                      return (
                        <li key={option.id}>
                          <button
                            type="button"
                            disabled={!user || vote.isPending}
                            aria-pressed={chosen}
                            onClick={() => vote.mutate(option.id)}
                            className="fab-tap w-full rounded-xl border border-border px-3 py-2 text-start text-sm hover:bg-surface-2 disabled:opacity-70"
                          >
                            <span className="flex items-center justify-between gap-2">
                              <span className="fab-truncate">
                                {option.label}
                                {chosen ? (
                                  <Check
                                    className="ms-1 inline-block"
                                    size={14}
                                    aria-hidden="true"
                                  />
                                ) : null}
                              </span>
                              <span className="shrink-0 text-xs text-muted">
                                {formatNumber(share, language)}%
                              </span>
                            </span>
                            <ProgressBar value={share} label={option.label} className="mt-2" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="mt-3 text-xs text-muted">
                    {t('post.pollVotes', { votes: formatNumber(totalVotes, language) })}
                  </p>
                  {!user ? <p className="mt-1 text-xs text-muted">{t('post.pollSignIn')}</p> : null}
                </Card>
              ) : null}

              {post.tags.length > 0 ? (
                <>
                  <ul className="mt-6 flex flex-wrap gap-2">
                    {post.tags.map((tag) => (
                      <li key={tag}>
                        <Link to={`/tag/${tag}`}>
                          <Chip>#{tag}</Chip>
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <Link
                    to={ROUTES.tags}
                    className="mt-2 inline-block text-xs text-muted hover:text-text"
                  >
                    {t('tag.directoryTitle')}
                  </Link>
                </>
              ) : null}

              <div className="mt-6 border-t border-border pt-4">
                <ReactionBar
                  postId={post.id}
                  slug={post.slug}
                  title={post.title.length > 0 ? post.title : post.excerpt}
                  likes={post.likes}
                  comments={post.comments}
                  onCommentClick={() => {
                    document
                      .getElementById('comments-heading')
                      ?.scrollIntoView({ behavior: 'smooth' });
                  }}
                />
              </div>

              <AdSlot
                placement="article"
                topic={post.tags[0]}
                topics={[
                  ...post.tags,
                  post.kind,
                  ...(post.codeLanguage ? [post.codeLanguage] : []),
                ]}
                contentLanguage={post.language}
                slotIndex={findInlineAdSplit(post.body, post.kind) > 0 ? 1 : 0}
                slotContext="post_article"
                variant="editorial"
                className="mt-6"
              />

              {includesBillboardPlacement(billboardPlacements, 'post_footer') ? (
                <BillboardSlot
                  placement="post_footer"
                  tags={post.tags}
                  slotIndex={0}
                  pageKey={pageKey}
                  className="mt-6"
                />
              ) : null}
              {includesBillboardPlacement(billboardPlacements, 'post_comments_top') ? (
                <BillboardSlot
                  placement="post_comments_top"
                  tags={post.tags}
                  slotIndex={0}
                  pageKey={pageKey}
                  className="mt-6"
                />
              ) : null}
              {post.author && !authorSidebarIsDesktop ? (
                <div className="mt-8">
                  <PostSidebar
                    mobile
                    authorUid={post.author.uid}
                    authorName={post.author.displayName}
                    authorUsername={post.author.username}
                    authorAvatarUrl={post.author.avatarUrl}
                    pageKey={pageKey}
                  />
                </div>
              ) : null}
              <div className="mt-8">
                <CommentThread
                  postId={post.id}
                  postAuthorUid={post.author?.uid ?? ''}
                  isQuestion={post.kind === 'question'}
                  allowComments={post.allowComments}
                  postSlug={post.slug}
                />
              </div>
            </div>
            {post.author && authorSidebarIsDesktop ? (
              <aside aria-label="Post sidebar">
                <PostSidebar
                  authorUid={post.author.uid}
                  authorName={post.author.displayName}
                  authorUsername={post.author.username}
                  authorAvatarUrl={post.author.avatarUrl}
                  pageKey={pageKey}
                />
              </aside>
            ) : null}
          </div>
        </article>
      )}

      <Modal
        open={confirmingDelete}
        onClose={() => {
          setConfirmingDelete(false);
        }}
        title={t('post.deleteTitle')}
        closeLabel={t('common.close')}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => {
                setConfirmingDelete(false);
              }}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="secondary"
              loading={trashPost.isPending}
              onClick={() => {
                trashPost.mutate();
              }}
            >
              {t('post.deleteToTrash')}
            </Button>
            <Button
              variant="danger"
              loading={erasePost.isPending}
              onClick={() => {
                erasePost.mutate();
              }}
            >
              {t('post.deleteForever')}
            </Button>
          </div>
        }
      >
        <p className="text-sm">{t('post.deleteBody')}</p>
      </Modal>
    </>
  );
}
