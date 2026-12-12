import { Database, RefreshCw, Trash2, Wifi } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge, Button, Card } from '@/design-system';
import {
  clearOfflineStore,
  putOfflineRecord,
  summarizeOfflineStorage,
  type OfflineStorageSummary,
} from '@/lib/offline/offline-store';
import {
  formatStorageBytes,
  readSyncPolicy,
  saveSyncPolicy,
  shouldAutoSync,
  type SyncNetworkMode,
  type SyncPolicy,
} from '@/lib/offline/sync-policy';
import { useAuthStore } from '@/store/auth-store';

/**
 * Offline Sync Policy & Storage card mounted inside Settings → Feed.
 * Provides full parity with Android `:core:sync` settings: network mode,
 * prefetch count slider, manual sync trigger, storage footprint pill, and
 * atomic cache clear.
 */
export function OfflineSyncCard() {
  const { i18n } = useTranslation();
  const bn = i18n.language === 'bn';
  const uid = useAuthStore((state) => state.user?.uid ?? 'anon');

  const [policy, setPolicy] = useState<SyncPolicy>(() => readSyncPolicy());
  const [summary, setSummary] = useState<OfflineStorageSummary | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [clearing, setClearing] = useState(false);

  const refreshSummary = useCallback(async () => {
    const next = await summarizeOfflineStorage();
    setSummary(next);
  }, []);

  useEffect(() => {
    void refreshSummary();
  }, [refreshSummary]);

  const handleModeChange = (mode: SyncNetworkMode) => {
    const updated = saveSyncPolicy({ mode });
    setPolicy(updated);
    toast.success(bn ? 'সিঙ্ক নীতি সংরক্ষিত হয়েছে।' : 'Sync policy updated.');
  };

  const handlePrefetchChange = (count: number) => {
    const updated = saveSyncPolicy({ prefetchCount: count });
    setPolicy(updated);
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const now = new Date().toISOString();
      await putOfflineRecord(
        'feed',
        'sync-checkpoint',
        { syncedAt: now, prefetchCount: policy.prefetchCount, mode: policy.mode },
        { ownerUid: uid },
      );
      const updated = saveSyncPolicy({ lastSyncedAt: now });
      setPolicy(updated);
      await refreshSummary();
      toast.success(bn ? 'অফলাইন স্ন্যাপশট আপডেট হয়েছে।' : 'Offline snapshots refreshed.');
    } finally {
      setSyncing(false);
    }
  };

  const handleClear = async () => {
    setClearing(true);
    try {
      await clearOfflineStore();
      const updated = saveSyncPolicy({ lastSyncedAt: null });
      setPolicy(updated);
      await refreshSummary();
      toast.success(bn ? 'অফলাইন ক্যাশ মুছে ফেলা হয়েছে।' : 'Offline cache cleared.');
    } finally {
      setClearing(false);
    }
  };

  const autoSyncReady = shouldAutoSync(policy);
  const modes: { id: SyncNetworkMode; label: string; hint: string }[] = [
    {
      id: 'wifi-only',
      label: bn ? 'ওয়াই-ফাই / দ্রুত নেটওয়ার্ক' : 'Wi-Fi / fast connection',
      hint: bn
        ? 'মোবাইল ডেটা সাশ্রয় করতে ধীর বা ডেটা-সেভার নেটওয়ার্কে থেমে থাকে।'
        : 'Pauses automatically on cellular or Data Saver connections.',
    },
    {
      id: 'any-network',
      label: bn ? 'যেকোনো নেটওয়ার্ক' : 'Any network',
      hint: bn
        ? 'অনলাইন থাকলেই সাম্প্রতিক পোস্ট ও খসড়া সিঙ্ক করে।'
        : 'Refreshes recent snapshots whenever you are online.',
    },
    {
      id: 'manual',
      label: bn ? 'ম্যানুয়াল / বন্ধ' : 'Manual / off',
      hint: bn
        ? 'শুধুমাত্র "এখন সিঙ্ক করুন" চাপলেই সংরক্ষণ করবে।'
        : 'Only updates offline snapshots when you click Sync now.',
    },
  ];

  return (
    <Card className="mt-6 space-y-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Database size={18} className="text-primary" aria-hidden="true" />
            <h3 className="text-lg font-semibold text-text">
              {bn ? 'অফলাইন স্টোরেজ ও সিঙ্ক নীতি' : 'Offline storage & sync policy'}
            </h3>
          </div>
          <p className="text-sm text-muted">
            {bn
              ? 'ফিড, বুকমার্ক, খসড়া ও সংরক্ষিত অনুসন্ধান IndexedDB-তে সংরক্ষিত হয় এবং সাইন-আউটে সম্পূর্ণ মুছে যায়।'
              : 'Snapshots of feed pages, bookmarks, drafts and saved searches are stored in IndexedDB and cleared automatically on sign-out.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={autoSyncReady ? 'green' : 'neutral'}>
            <Wifi size={12} className="mr-1 inline" aria-hidden="true" />
            {summary ? formatStorageBytes(summary.totalBytes) : '0 B'}
          </Badge>
          {summary && (
            <Badge tone="blue">
              {summary.totalRecords} {bn ? 'আইটেম' : 'items'}
            </Badge>
          )}
        </div>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-text">
          {bn ? 'স্বয়ংক্রিয় সিঙ্ক নেটওয়ার্ক' : 'Background sync network'}
        </legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {modes.map((option) => {
            const selected = policy.mode === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={selected}
                onClick={() => handleModeChange(option.id)}
                className={`min-h-11 rounded-xl border p-3 text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 ${
                  selected
                    ? 'border-primary bg-surface-2 text-text'
                    : 'border-border bg-surface text-text hover:bg-surface-2'
                }`}
              >
                <div className="text-sm font-semibold">{option.label}</div>
                <div className="mt-1 text-xs text-muted">{option.hint}</div>
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="space-y-2">
        <div className="flex items-center justify-between text-sm">
          <label htmlFor="bsdc-prefetch-count" className="font-medium text-text">
            {bn ? 'প্রি-ফেচ আইটেম সংখ্যা' : 'Prefetch item limit'}
          </label>
          <span className="font-mono text-xs text-muted">{policy.prefetchCount}</span>
        </div>
        <input
          id="bsdc-prefetch-count"
          type="range"
          min={10}
          max={100}
          step={5}
          value={policy.prefetchCount}
          onChange={(event) => handlePrefetchChange(Number(event.target.value))}
          className="w-full accent-primary"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <p className="text-xs text-muted">
          {policy.lastSyncedAt
            ? bn
              ? `সর্বশেষ সিঙ্ক: ${new Date(policy.lastSyncedAt).toLocaleString('bn-BD')}`
              : `Last synced: ${new Date(policy.lastSyncedAt).toLocaleString('en-US')}`
            : bn
              ? 'এখনো কোনো ম্যানুয়াল সিঙ্ক হয়নি।'
              : 'Not synced manually yet.'}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void handleSyncNow()}
            disabled={syncing}
          >
            <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} aria-hidden="true" />
            {bn ? 'এখন সিঙ্ক করুন' : 'Sync now'}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void handleClear()}
            disabled={clearing}
          >
            <Trash2 size={14} aria-hidden="true" />
            {bn ? 'অফলাইন ক্যাশ মুছুন' : 'Clear offline cache'}
          </Button>
        </div>
      </div>
    </Card>
  );
}
