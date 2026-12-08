import { BookmarkX, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Seo } from '@/components/seo/Seo';
import { Badge, Button, Card, EmptyState, PageSkeleton, SectionHeading } from '@/design-system';
import {
  fetchMySavedOpportunities,
  toggleSavedOpportunity,
  type SavedOpportunityKind,
  type SavedOpportunityRow,
} from '@/lib/opportunities/saved-repository';
import { ROUTES } from '@/lib/site';
import { dataErrorKey } from '@/lib/supabase/errors';

const FILTER_KINDS: ReadonlyArray<{
  key: SavedOpportunityKind | 'all';
  labelEn: string;
  labelBn: string;
}> = [
  { key: 'all', labelEn: 'All', labelBn: 'সব' },
  { key: 'job', labelEn: 'Jobs', labelBn: 'চাকরি' },
  { key: 'gig', labelEn: 'Gigs', labelBn: 'গিগ' },
  { key: 'event', labelEn: 'Events', labelBn: 'ইভেন্ট' },
  { key: 'project', labelEn: 'Projects', labelBn: 'প্রজেক্ট' },
];

/**
 * Synced Saved Opportunities page (`/saved`) powered by `0206_bsdc_saved_items_and_wishlist.sql`.
 * Achieves 100% bidirectional parity with Android `SavedOpportunitiesScreen.kt`.
 */
export default function SavedOpportunitiesPage() {
  const { t, i18n } = useTranslation();
  const isBn = i18n.language === 'bn';
  const [kind, setKind] = useState<SavedOpportunityKind | 'all'>('all');
  const [rows, setRows] = useState<SavedOpportunityRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const list = await fetchMySavedOpportunities(kind === 'all' ? undefined : kind);
      setRows(list);
    } catch (error) {
      setFailed(true);
      toast.error(t(dataErrorKey(error)));
    } finally {
      setLoading(false);
    }
  }, [kind, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleRemove(row: SavedOpportunityRow) {
    try {
      const stillSaved = await toggleSavedOpportunity(row.kind, row.targetId);
      if (!stillSaved) {
        setRows((prev) => prev.filter((item) => item.id !== row.id));
        toast.success(isBn ? 'সংরক্ষিত তালিকা থেকে সরানো হয়েছে' : 'Removed from saved items');
      }
    } catch (error) {
      toast.error(t(dataErrorKey(error)));
    }
  }

  return (
    <>
      <Seo
        title={isBn ? 'সংরক্ষিত সুযোগসমূহ' : 'Saved Opportunities'}
        description={
          isBn
            ? 'ওয়েব ও অ্যান্ড্রয়েড জুড়ে সিঙ্ক করা আপনার সংরক্ষিত চাকরি, গিগ, ইভেন্ট ও প্রজেক্ট।'
            : 'Your saved jobs, gigs, events, and projects synced across Web and Android.'
        }
        path={ROUTES.saved}
        noindex
      />
      <div className="fab-container space-y-5 py-6 sm:py-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SectionHeading
            title={isBn ? 'সংরক্ষিত সুযোগসমূহ' : 'Saved Opportunities'}
            description={
              isBn
                ? 'সব ডিভাইসে স্বয়ংক্রিয়ভাবে সিঙ্ক থাকে।'
                : 'Synced automatically between BSDC Web and Android.'
            }
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              void load();
            }}
          >
            <RefreshCw size={14} aria-hidden="true" />
            {isBn ? 'রিফ্রেশ' : 'Refresh'}
          </Button>
        </div>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter saved items">
          {FILTER_KINDS.map((entry) => {
            const active = kind === entry.key;
            return (
              <button
                key={entry.key}
                type="button"
                onClick={() => setKind(entry.key)}
                className={
                  active
                    ? 'rounded-full border border-primary bg-primary px-3 py-1 text-xs font-semibold text-on-primary transition'
                    : 'rounded-full border border-border bg-surface-2 px-3 py-1 text-xs font-medium text-text transition hover:border-primary'
                }
              >
                {isBn ? entry.labelBn : entry.labelEn}
              </button>
            );
          })}
        </div>

        {loading ? (
          <PageSkeleton label={t('common.loading')} />
        ) : failed ? (
          <Card>
            <p className="text-sm text-danger-text">
              {isBn ? 'সংরক্ষিত তালিকা লোড করা যায়নি।' : 'Could not load saved opportunities.'}
            </p>
          </Card>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<BookmarkX size={22} />}
            title={isBn ? 'কোনো সংরক্ষিত আইটেম নেই' : 'No saved opportunities yet'}
            description={
              isBn
                ? 'চাকরি, গিগ, ইভেন্ট বা প্রজেক্টের “সংরক্ষণ” বোতামে চাপ দিলে তা এখানে জমা হবে।'
                : 'Save any job, gig, event, or project and it will sync here across all your devices.'
            }
          />
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {rows.map((row) => (
              <li key={row.id}>
                <Card className="flex items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <Badge tone="green">{row.kind.toUpperCase()}</Badge>
                    {row.note ? <p className="text-sm text-text">{row.note}</p> : null}
                    <p className="text-xs text-muted">
                      {row.targetId.slice(0, 8)} · {row.createdAt.slice(0, 10)}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={isBn ? 'সরান' : 'Remove saved item'}
                    onClick={() => {
                      void handleRemove(row);
                    }}
                  >
                    <BookmarkX size={16} aria-hidden="true" />
                  </Button>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
