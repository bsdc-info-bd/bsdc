import {
  BellRing,
  CheckCheck,
  Pin,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Seo } from '@/components/seo/Seo';
import { buildCollectionPageJsonLd, buildNoticeAnnouncementJsonLd } from '@/lib/seo/engine';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  PageSkeleton,
  SectionHeading,
} from '@/design-system';
import { formatAbsoluteDate } from '@/lib/format';
import { certificatePath, ROUTES } from '@/lib/site';
import { dataErrorKey } from '@/lib/supabase/errors';
import {
  acknowledgeNotice,
  fetchNoticeFeed,
  type PublicNotice,
} from '@/lib/trust/trust-repository';
import { selectIsSignedIn, useAuthStore } from '@/store/auth-store';

type PriorityFilter = 'all' | 'urgent' | 'important' | 'routine' | 'unacked';

function priorityTone(priority: string): 'danger' | 'warn' | 'blue' | 'neutral' {
  const lower = priority.toLowerCase();
  if (lower === 'urgent' || lower === 'critical') return 'danger';
  if (lower === 'important' || lower === 'high') return 'warn';
  if (lower === 'routine' || lower === 'normal') return 'blue';
  return 'neutral';
}

/**
 * Official BSDC Notice Board (`/notices`) powered by `notice_feed` and
 * `acknowledge_notice` RPCs — 100% bidirectional parity with Android
 * `:feature:verify` Notice tab.
 */
export default function NoticesPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'bn';
  const bn = language === 'bn';
  const isSignedIn = useAuthStore(selectIsSignedIn);

  const [notices, setNotices] = useState<PublicNotice[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<PriorityFilter>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const list = await fetchNoticeFeed(60);
      setNotices(list);
    } catch (err) {
      setFailed(true);
      toast.error(t(dataErrorKey(err)));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  const urgentUnacked = useMemo(
    () =>
      notices.filter(
        (n) =>
          (n.priority === 'urgent' || n.requiresAck) && !n.acknowledged,
      ),
    [notices],
  );

  const visible = useMemo(() => {
    const filtered = notices.filter((n) => {
      if (filter === 'all') return true;
      if (filter === 'unacked') return n.requiresAck && !n.acknowledged;
      return n.priority.toLowerCase() === filter;
    });
    return [...filtered].sort((a, b) => Number(b.pinned) - Number(a.pinned));
  }, [filter, notices]);

  async function handleAck(notice: PublicNotice) {
    if (!isSignedIn) {
      toast.info(
        bn ? 'নোটিশ নিশ্চিত করতে অনুগ্রহ করে সাইন ইন করুন।' : 'Please sign in to acknowledge notices.',
      );
      return;
    }
    setBusyId(notice.id);
    try {
      await acknowledgeNotice(notice.id);
      setNotices((prev) =>
        prev.map((row) => (row.id === notice.id ? { ...row, acknowledged: true } : row)),
      );
      toast.success(bn ? 'নোটিশ পাঠ নিশ্চিত হয়েছে' : 'Notice acknowledged');
    } catch (err) {
      toast.error(t(dataErrorKey(err)));
    } finally {
      setBusyId(null);
    }
  }

  const filterChips: ReadonlyArray<{ id: PriorityFilter; label: string }> = [
    { id: 'all', label: bn ? 'সব' : 'All' },
    { id: 'urgent', label: bn ? 'জরুরি' : 'Urgent' },
    { id: 'important', label: bn ? 'গুরুত্বপূর্ণ' : 'Important' },
    { id: 'routine', label: bn ? 'সাধারণ' : 'Routine' },
    { id: 'unacked', label: bn ? 'অসম্মত/বাকি' : 'Needs Ack' },
  ];

  const seoJsonLd = useMemo(() => {
    const nodes: Record<string, unknown>[] = [
      buildCollectionPageJsonLd({
        name: bn ? 'অফিশিয়াল নোটিশ বোর্ড' : 'Official Notice Board',
        description: 'Verified official announcements and notices issued by BSDC.',
        path: ROUTES.notices,
        items: notices.slice(0, 10).map((notice) => ({
          name: notice.title,
          path: notice.code ? certificatePath(notice.code) : ROUTES.notices,
          ...(notice.summary ? { description: notice.summary } : {}),
        })),
      }),
      ...notices.slice(0, 5).map((notice) =>
        buildNoticeAnnouncementJsonLd({
          name: notice.title,
          text: notice.summary || notice.body || notice.title,
          ...(notice.code ? { code: notice.code } : {}),
          datePosted: notice.publishAt ?? new Date().toISOString(),
          path: notice.code ? certificatePath(notice.code) : ROUTES.notices,
        }),
      ),
    ];
    return nodes;
  }, [notices, bn]);

  return (
    <>
      <Seo
        title={bn ? 'অফিশিয়াল নোটিশ বোর্ড' : 'Official Notice Board'}
        description={
          bn
            ? 'বাংলাদেশ সফটওয়্যার ডেভেলপার কমিউনিটির যাচাইকৃত অফিশিয়াল ঘোষণা ও নোটিশ।'
            : 'Verified official announcements and notices issued by BSDC.'
        }
        path={ROUTES.notices}
        breadcrumbs={[
          { name: bn ? 'হোম' : 'Home', path: ROUTES.home },
          { name: bn ? 'নোটিশ বোর্ড' : 'Notices', path: ROUTES.notices },
        ]}
        jsonLd={seoJsonLd}
      />

      <div className="fab-container max-w-3xl space-y-5 py-6 sm:py-10">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <SectionHeading
            title={bn ? 'অফিশিয়াল নোটিশ বোর্ড' : 'Official Notice Board'}
            description={
              bn
                ? 'প্রতিটি নোটিশে স্বতন্ত্র যাচাইকরণ কোড যুক্ত থাকে।'
                : 'Every official notice carries a verifiable BSDC document code.'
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
            {bn ? 'রিফ্রেশ' : 'Refresh'}
          </Button>
        </div>

        {urgentUnacked.length > 0 ? (
          <Alert
            tone="warning"
            title={
              bn
                ? `${urgentUnacked.length}টি জরুরি বা নিশ্চিতকরণযোগ্য নোটিশ অপেক্ষমাণ আছে`
                : `${urgentUnacked.length} urgent or acknowledgement-required notice(s) pending`
            }
          >
            <p className="text-xs">
              {bn
                ? 'নিচে সংশ্লিষ্ট নোটিশ পড়ে “পড়েছি / নিশ্চিত” বোতামে চাপ দিন।'
                : 'Review the highlighted notices below and tap Acknowledge once read.'}
            </p>
          </Alert>
        ) : null}

        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter notices">
          {filterChips.map((chip) => {
            const active = filter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setFilter(chip.id)}
                className={
                  active
                    ? 'rounded-full border border-primary bg-primary px-3 py-1 text-xs font-semibold text-on-primary transition'
                    : 'rounded-full border border-border bg-surface-2 px-3 py-1 text-xs font-medium text-text transition hover:border-primary'
                }
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        {loading ? (
          <PageSkeleton label={t('common.loading')} />
        ) : failed ? (
          <Alert
            tone="danger"
            title={bn ? 'নোটিশ লোড করা যায়নি।' : 'Could not load official notices.'}
          />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={<BellRing size={22} />}
            title={bn ? 'কোনো নোটিশ নেই' : 'No notices match this filter'}
            description={
              bn
                ? 'নতুন অফিশিয়াল ঘোষণা প্রকাশিত হলে এখানে দেখা যাবে।'
                : 'Published official BSDC notices will appear here.'
            }
          />
        ) : (
          <ul className="space-y-4">
            {visible.map((notice) => (
              <li key={notice.id}>
                <Card className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {notice.pinned ? (
                        <Badge tone="green">
                          <Pin size={12} className="mr-1 inline" aria-hidden="true" />
                          {bn ? 'পিন করা' : 'Pinned'}
                        </Badge>
                      ) : null}
                      <Badge tone={priorityTone(notice.priority)}>
                        {notice.priority.toUpperCase()}
                      </Badge>
                      <Badge tone="neutral">{notice.category}</Badge>
                      {notice.requiresAck && !notice.acknowledged ? (
                        <Badge tone="warn">{bn ? 'অপঠিত' : 'Action needed'}</Badge>
                      ) : null}
                    </div>
                    {notice.publishAt ? (
                      <span className="text-xs text-muted">
                        {formatAbsoluteDate(new Date(notice.publishAt), language)}
                      </span>
                    ) : null}
                  </div>

                  <div>
                    <h2 className="text-lg font-bold text-text">{notice.title}</h2>
                    {notice.summary ? (
                      <p className="mt-1 text-sm font-medium text-muted">{notice.summary}</p>
                    ) : null}
                    {notice.body ? (
                      <p className="mt-2 whitespace-pre-line text-sm leading-6 text-text">
                        {notice.body}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                    <Link
                      to={certificatePath(notice.code)}
                      className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-primary hover:underline"
                    >
                      <ShieldCheck size={14} aria-hidden="true" />
                      {notice.code}
                    </Link>

                    {notice.acknowledged ? (
                      <Badge tone="green">
                        <CheckCheck size={12} className="mr-1 inline" aria-hidden="true" />
                        {bn ? 'নিশ্চিতকৃত' : 'Acknowledged'}
                      </Badge>
                    ) : notice.requiresAck ? (
                      <Button
                        type="button"
                        size="sm"
                        disabled={busyId === notice.id}
                        onClick={() => {
                          void handleAck(notice);
                        }}
                      >
                        <CheckCheck size={14} aria-hidden="true" />
                        {busyId === notice.id
                          ? bn
                            ? 'সংরক্ষণ হচ্ছে...'
                            : 'Saving...'
                          : bn
                            ? 'পড়েছি / নিশ্চিত'
                            : 'Acknowledge'}
                      </Button>
                    ) : null}
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
