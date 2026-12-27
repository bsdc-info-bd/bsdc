import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/design-system';
import { isConfigured } from '@/lib/env';
import { ROUTES } from '@/lib/site';
import { dataErrorKey } from '@/lib/supabase/errors';
import { selectIsSignedIn, useAuthStore } from '@/store/auth-store';

interface TagFollowButtonProps {
  slug: string;
  /** The directory supplies the shared follow list; a tag page lets this control fetch one row. */
  followed?: boolean;
  onChange?: (followed: boolean) => void;
  size?: 'sm' | 'md';
}

export function TagFollowButton({ slug, followed, onChange, size = 'sm' }: TagFollowButtonProps) {
  const { t } = useTranslation();
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const signedIn = useAuthStore(selectIsSignedIn);
  const queryClient = useQueryClient();
  const stateKey = ['tag-follow', uid ?? 'anon', slug] as const;

  const state = useQuery({
    queryKey: stateKey,
    queryFn: async () => {
      const repository = await import('@/lib/tags/tag-repository');
      return repository.fetchTagFollowState(uid ?? '', slug);
    },
    enabled: followed === undefined && signedIn && isConfigured.supabase,
    staleTime: 60_000,
  });

  const mutation = useMutation({
    mutationFn: async () => {
      const repository = await import('@/lib/tags/tag-repository');
      return repository.toggleTagFollow(slug);
    },
    onSuccess: (next) => {
      queryClient.setQueryData(stateKey, next);
      onChange?.(next);
      if (uid) {
        void queryClient.invalidateQueries({ queryKey: ['tag-follows', uid] });
        void queryClient.invalidateQueries({ queryKey: ['activity-personalization', uid] });
      }
      toast.success(next ? t('tag.followed') : t('tag.unfollowed'));
    },
    onError: (error) => {
      toast.error(t(dataErrorKey(error)));
    },
  });

  if (!signedIn || !uid) {
    return (
      <Link to={ROUTES.login}>
        <Button variant="outline" size={size} iconStart={<Bell size={14} />}>
          {t('tag.followSignIn')}
        </Button>
      </Link>
    );
  }

  const isFollowed = followed ?? state.data ?? false;
  return (
    <Button
      variant={isFollowed ? 'secondary' : 'primary'}
      size={size}
      loading={mutation.isPending}
      aria-pressed={isFollowed}
      iconStart={isFollowed ? <Check size={14} /> : <Bell size={14} />}
      onClick={() => {
        mutation.mutate();
      }}
    >
      {isFollowed ? t('tag.following') : t('tag.follow')}
    </Button>
  );
}
