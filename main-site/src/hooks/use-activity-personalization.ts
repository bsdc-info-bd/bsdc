import { useQuery } from '@tanstack/react-query';
import { isConfigured } from '@/lib/env';
import {
  DEFAULT_PERSONALIZATION,
  type ActivityPersonalization,
} from '@/lib/personalization/activity';
import { useProfileStore } from '@/store/profile-store';
import { useAuthStore } from '@/store/auth-store';

/** Loads activity signals only for the signed-in member who owns them. */
export function useActivityPersonalization(): {
  personalization: ActivityPersonalization;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
} {
  const uid = useAuthStore((state) => state.user?.uid ?? null);
  const profile = useProfileStore((state) => state.profile);
  const interests = profile?.interests ?? [];
  const interestKey = [...interests].sort().join(',');

  const query = useQuery({
    queryKey: ['activity-personalization', uid ?? 'anon', interestKey],
    queryFn: async () => {
      const repository = await import('@/lib/personalization/personalization-repository');
      return repository.fetchActivityPersonalization(uid ?? '', interests);
    },
    enabled: uid !== null && isConfigured.supabase,
    staleTime: 5 * 60_000,
    retry: 1,
  });

  return {
    personalization: query.data ?? DEFAULT_PERSONALIZATION,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: () => {
      void query.refetch();
    },
  };
}
