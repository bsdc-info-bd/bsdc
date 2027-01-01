import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal } from '@/design-system';
import { getSupabase } from '@/lib/supabase/client';
import { toDataError } from '@/lib/supabase/errors';
import type { Post } from '@/lib/content/post-repository';
import { cn } from '@/lib/cn';

const PIN_RANKS = [1, 2, 3] as const;

/**
 * The admin pin dialog: assign a priority rank 1–3 or unpin the post. The
 * database enforces the admin role, the rank range, one pin per rank, and
 * shifts colliding pins down; this dialog only presents the choice.
 */
export function PinPostDialog({ post, onClose }: { post: Post | null; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [rank, setRank] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Pre-select the post's current rank so "Apply" is a no-op until the admin
  // deliberately chooses a different one.
  useEffect(() => {
    setRank(typeof post?.pinRank === 'number' ? post.pinRank : null);
    setError('');
  }, [post]);

  if (!post) return null;
  const pinned = typeof post.pinRank === 'number';

  async function apply(): Promise<void> {
    if (!post || rank === null || busy) return;
    setBusy(true);
    setError('');
    try {
      const { error: rpcError } = await getSupabase().rpc('admin_pin_post', {
        p_post_id: post.id,
        p_rank: rank,
      });
      if (rpcError) throw toDataError(rpcError);
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
      void queryClient.invalidateQueries({ queryKey: ['post'] });
      onClose();
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : t('post.pinError', 'Could not update the pin.'),
      );
    } finally {
      setBusy(false);
    }
  }

  async function unpin(): Promise<void> {
    if (!post || busy) return;
    setBusy(true);
    setError('');
    try {
      const { error: rpcError } = await getSupabase().rpc('admin_pin_post', {
        p_post_id: post.id,
        p_rank: null,
      });
      if (rpcError) throw toDataError(rpcError);
      void queryClient.invalidateQueries({ queryKey: ['feed'] });
      void queryClient.invalidateQueries({ queryKey: ['post'] });
      onClose();
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : t('post.pinError', 'Could not update the pin.'),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={post !== null}
      onClose={onClose}
      title={t('post.pinTitle', 'Pin this post')}
      closeLabel={t('common.close', 'Close')}
    >
      <p className="text-sm text-muted">
        {t(
          'post.pinHint',
          'Pinned posts lead the community feed in priority order (1 first). Giving a rank that is already taken shifts the other pins down; a pin pushed past rank 3 is released.',
        )}
      </p>
      <div
        className="mt-4 grid gap-2"
        role="radiogroup"
        aria-label={t('post.pinRank', 'Priority rank')}
      >
        {PIN_RANKS.map((value) => {
          const active = rank === value;
          const taken = post.pinRank === value;
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setRank(value)}
              className={cn(
                'flex items-center justify-between rounded-lg border px-3 py-2.5 text-sm transition',
                active
                  ? 'border-green-500 bg-success-soft text-green-900'
                  : 'border-border bg-white hover:border-green-300',
              )}
            >
              <span className="font-semibold">
                {t('post.pinRankN', 'Rank {{rank}}', { rank: value })}
              </span>
              {taken ? (
                <span className="text-xs font-medium text-muted">
                  {t('post.currentRank', 'this post')}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {error ? (
        <p className="mt-3 text-sm font-medium text-danger-text" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        {pinned ? (
          <Button variant="outline" onClick={() => void unpin()} disabled={busy}>
            {t('post.unpin', 'Unpin')}
          </Button>
        ) : null}
        <Button onClick={() => void apply()} disabled={rank === null || busy}>
          {t('post.applyPin', 'Apply')}
        </Button>
      </div>
    </Modal>
  );
}
