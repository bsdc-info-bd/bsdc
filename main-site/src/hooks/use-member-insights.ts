import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { fetchMemberInsights, syncDeviceTimezone } from '@/lib/member-insights/repository';
import { detectDeviceTimezone } from '@/lib/member-insights/types';
import { isConfigured } from '@/lib/env';
import { useAuthStore } from '@/store/auth-store';

/** Keeps the server timezone aligned with the device without asking for location. */
export function useDeviceTimezoneSync(): void {
  const uid = useAuthStore((state) => state.user?.uid);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!uid || !isConfigured.supabase) return;
    let active = true;
    void syncDeviceTimezone()
      .then(() => {
        if (active) void queryClient.invalidateQueries({ queryKey: ['member-insights', uid] });
      })
      .catch(() => {
        // A timezone sync is an enhancement; the existing saved zone remains usable.
      });
    return () => {
      active = false;
    };
  }, [uid, queryClient]);
}

export function useMemberInsights() {
  const uid = useAuthStore((state) => state.user?.uid);
  const timezone = useMemo(() => detectDeviceTimezone(), []);
  return useQuery({
    queryKey: ['member-insights', uid, timezone],
    queryFn: () => fetchMemberInsights(timezone),
    enabled: Boolean(uid) && isConfigured.supabase,
    staleTime: 60_000,
    retry: 1,
  });
}
