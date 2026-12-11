import {
  Bell,
  BellOff,
  BookmarkPlus,
  Mic,
  MicOff,
  Search as SearchIcon,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { VerifiedNameGlyph } from '@/components/badge/VerifiedNameGlyph';
import { toast } from 'sonner';
import { AdSlot } from '@/components/ads/AdSlot';
import { Seo } from '@/components/seo/Seo';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Chip,
  EmptyState,
  PageSkeleton,
  SectionHeading,
  Tabs,
  TextField,
} from '@/design-system';
import { useRichSuggestions, useSearch, useTrendingSearches } from '@/hooks/use-search';
import {
  deleteSavedSearch,
  listSavedSearches,
  normaliseSavedSearchScope,
  saveSearchQuery,
  setSavedSearchAlert,
  type SavedSearchRow,
} from '@/lib/search/saved-searches-repository';
import { highlight, resultPath, SEARCH_KINDS, type SearchKind } from '@/lib/search/search-types';
import { useVoiceSearch } from '@/lib/search/use-voice-search';
import { formatNumber } from '@/lib/format';
import { ROUTES, SITE } from '@/lib/site';
import { dataErrorKey } from '@/lib/supabase/errors';
import { useAuthStore } from '@/store/auth-store';

/** Global search across everything the member is allowed to see. */
export default function SearchPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'en' ? 'en' : 'bn';
  const bn = language === 'bn';
  const navigate = useNavigate();
  const uid = useAuthStore((s) => s.user?.uid ?? null);
  const [params, setParams] = useSearchParams();
  const initial = params.get('q') ?? '';
  const [input, setInput] = useState(initial);
  const [kind, setKind] = useState<SearchKind | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [savedSearches, setSavedSearches] = useState<SavedSearchRow[]>([]);
  const [savingSearch, setSavingSearch] = useState(false);

  const voice = useVoiceSearch({
    language,
    onTranscript: (spoken) => {
      setInput(spoken);
      setShowSuggestions(true);
    },
  });

  const loadSaved = useCallback(async () => {
    if (!uid) {
      setSavedSearches([]);
      return;
    }
    try {
      const list = await listSavedSearches(12);
      setSavedSearches(list);
    } catch {
      // Non-blocking: search remains usable if saved_searches fetch fails.
    }
  }, [uid]);

  useEffect(() => {
    void loadSaved();
  }, [loadSaved]);

  async function handleSaveCurrentSearch() {
    if (!uid || input.trim().length < 2) return;
    setSavingSearch(true);
    try {
      const scope = normaliseSavedSearchScope(kind ?? 'all');
      const saved = await saveSearchQuery(uid, input.trim(), scope);
      setSavedSearches((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)]);
      toast.success(bn ? 'অনুসন্ধান সংরক্ষিত হয়েছে' : 'Search saved across devices');
    } catch (err) {
      toast.error(t(dataErrorKey(err)));
    } finally {
      setSavingSearch(false);
    }
  }

  async function handleToggleAlert(row: SavedSearchRow) {
    const next = !row.alertEnabled;
    try {
      await setSavedSearchAlert(row.id, next);
      setSavedSearches((prev) =>
        prev.map((item) => (item.id === row.id ? { ...item, alertEnabled: next } : item)),
      );
      toast.success(
        next
          ? bn
            ? 'নতুন ফলাফলের অ্যালার্ট চালু হয়েছে'
            : 'New-match alert enabled'
          : bn
            ? 'অ্যালার্ট বন্ধ হয়েছে'
            : 'Alert paused',
      );
    } catch (err) {
      toast.error(t(dataErrorKey(err)));
    }
  }

  async function handleDeleteSaved(id: string) {
    try {
      await deleteSavedSearch(id);
      setSavedSearches((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      toast.error(t(dataErrorKey(err)));
    }
  }

  const state = useSearch(input, kind);
  const { suggestions } = useRichSuggestions(input);
  const trending = useTrendingSearches();

  // The address bar follows the box, so a result list can be shared or kept.
  useEffect(() => {
    const trimmed = input.trim();
    const current = params.get('q') ?? '';
    if (trimmed === current) return;
    const next = new URLSearchParams(params);
    if (trimmed.length === 0) next.delete('q');
    else next.set('q', trimmed);
    setParams(next, { replace: true });
  }, [input, params, setParams]);

  const resultsNode = (
    <>
      {state.isLoading ? <PageSkeleton label={t('common.loading')} /> : null}
      {state.isError ? <Alert tone="danger" title={t('search.failed')} className="mt-4" /> : null}

      {state.isEmpty ? (
        <div className="mt-4">
          <EmptyState
            icon={<SearchIcon size={22} />}
            title={t('search.emptyTitle')}
            description={t('search.emptyBody')}
          />
        </div>
      ) : null}

      {state.groups.map((group) => (
        <section key={group.kind} className="mt-6" aria-labelledby={`results-${group.kind}`}>
          <h2 id={`results-${group.kind}`} className="text-sm font-semibold">
            {t(`search.kinds.${group.kind}`)}{' '}
            <span className="text-muted">({formatNumber(group.results.length, language)})</span>
          </h2>
          <ul className="mt-2 grid gap-2">
            {group.results.map((result) => (
              <Card as="li" key={`${result.kind}-${result.id}`}>
                <Link to={resultPath(result)} className="fab-link block">
                  <span className="flex items-center gap-2">
                    <Badge tone="neutral">{t(`search.kinds.${result.kind}`)}</Badge>
                    <span className="font-semibold">
                      {highlight(result.title, state.text).map((segment, index) => (
                        <span
                          key={`${segment.text}-${String(index)}`}
                          className={segment.match ? 'bg-success-soft text-green-900' : undefined}
                        >
                          {segment.text}
                        </span>
                      ))}
                    </span>
                    {result.kind === 'person' ? (
                      <VerifiedNameGlyph
                        verifiedUntil={result.verifiedUntil}
                        language={language}
                        className="align-middle"
                      />
                    ) : null}
                  </span>
                </Link>
                {result.subtitle.length > 0 ? (
                  <p className="mt-1 line-clamp-2 text-sm text-muted">{result.subtitle}</p>
                ) : null}
              </Card>
            ))}
          </ul>
        </section>
      ))}
    </>
  );

  const tabs = [
    { id: 'all', label: t('search.all'), content: resultsNode },
    ...SEARCH_KINDS.map((item) => ({
      id: item,
      label: t(`search.kinds.${item}`),
      content: resultsNode,
    })),
  ];

  return (
    <>
      <Seo
        title={t('search.metaTitle')}
        description={t('search.metaDescription')}
        path={ROUTES.search}
        noindex
        jsonLd={[
          {
            '@type': 'SearchResultsPage',
            name: t('search.title'),
            url: `${SITE.url}${ROUTES.search}`,
            isPartOf: { '@id': `${SITE.url}/#website` },
          },
        ]}
      />

      <div className="fab-container max-w-3xl py-6 sm:py-10">
        <SectionHeading title={t('search.title')} description={t('search.description')} />

        <Card className="relative mt-4">
          <div className="relative flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <TextField
                label={t('search.label')}
                hint={t('search.hint')}
                type="search"
                value={input}
                maxLength={120}
                onFocus={() => setShowSuggestions(true)}
                onBlur={() => {
                  window.setTimeout(() => setShowSuggestions(false), 160);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setShowSuggestions(false);
                }}
                onChange={(event) => {
                  setInput(event.target.value);
                  setShowSuggestions(true);
                }}
              />
            </div>
            <button
              type="button"
              aria-label={
                voice.listening
                  ? bn
                    ? 'ভয়েস সার্চ বন্ধ করুন'
                    : 'Stop voice search'
                  : bn
                    ? 'ভয়েস সার্চ চালু করুন'
                    : 'Start voice search'
              }
              aria-pressed={voice.listening}
              title={
                voice.supported
                  ? bn
                    ? 'বাংলা/ইংরেজিতে বলে খুঁজুন'
                    : 'Search by voice'
                  : bn
                    ? 'এই ব্রাউজারে ভয়েস সার্চ সাপোর্ট নেই'
                    : 'Voice search unavailable in this browser'
              }
              onClick={voice.toggle}
              className={
                voice.listening
                  ? 'fab-tap mb-5 inline-flex h-10 w-10 shrink-0 animate-pulse items-center justify-center rounded-xl border border-primary bg-primary text-on-primary'
                  : 'fab-tap mb-5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-muted hover:border-primary hover:bg-surface-2 hover:text-text'
              }
            >
              {voice.listening ? (
                <MicOff size={16} aria-hidden="true" />
              ) : (
                <Mic size={16} aria-hidden="true" />
              )}
            </button>
            {uid && input.trim().length >= 2 ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={savingSearch}
                className="mb-5 h-10 shrink-0"
                onClick={() => {
                  void handleSaveCurrentSearch();
                }}
              >
                <BookmarkPlus size={15} aria-hidden="true" />
                <span className="hidden sm:inline">{bn ? 'সংরক্ষণ' : 'Save'}</span>
              </Button>
            ) : null}
            {input.length > 0 ? (
              <button
                type="button"
                aria-label={t('search.clear')}
                onClick={() => {
                  setInput('');
                  setShowSuggestions(false);
                }}
                className="fab-tap mb-5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-surface text-muted hover:bg-surface-2 hover:text-text"
              >
                <X size={16} aria-hidden="true" />
              </button>
            ) : null}
          </div>

          {voice.listening ? (
            <div
              role="status"
              aria-live="polite"
              className="mt-2 flex items-center gap-2 rounded-xl border border-primary/40 bg-surface-2 px-3 py-2 text-xs text-text"
            >
              <span className="inline-flex items-end gap-0.5" aria-hidden="true">
                <span className="h-2.5 w-1 animate-pulse rounded-full bg-primary" />
                <span className="h-4 w-1 animate-pulse rounded-full bg-primary" />
                <span className="h-3 w-1 animate-pulse rounded-full bg-primary" />
              </span>
              <span className="min-w-0 flex-1 truncate font-medium">
                {voice.interimTranscript ||
                  (bn ? 'শুনছি… বাংলা বা ইংরেজিতে বলুন' : 'Listening… speak in English or Bangla')}
              </span>
              <button
                type="button"
                onClick={voice.stop}
                className="text-xs font-semibold text-primary hover:underline"
              >
                {bn ? 'থামুন' : 'Stop'}
              </button>
            </div>
          ) : null}

          {voice.error ? (
            <Alert
              tone="warning"
              className="mt-2"
              title={
                voice.error === 'not-allowed'
                  ? bn
                    ? 'মাইক্রোফোনের অনুমতি দেওয়া হয়নি — ব্রাউজার সেটিংস থেকে অনুমতি দিন।'
                    : 'Microphone permission denied — allow access in your browser site settings.'
                  : voice.error === 'unsupported'
                    ? bn
                      ? 'এই ব্রাউজারে Web Speech ভয়েস সার্চ সমর্থিত নয়।'
                      : 'Voice search is not supported in this browser.'
                    : voice.error === 'no-speech'
                      ? bn
                        ? 'কোনো কথা শোনা যায়নি — আবার চেষ্টা করুন।'
                        : 'No speech detected — please try again.'
                      : bn
                        ? 'ভয়েস সার্চ শুরু করা যায়নি।'
                        : 'Could not start voice search.'
              }
            />
          ) : null}

          {savedSearches.length > 0 ? (
            <div className="mt-3 border-t border-border pt-3">
              <p className="mb-2 text-xs font-semibold text-muted">
                {bn ? 'সংরক্ষিত অনুসন্ধান (সিঙ্কড)' : 'Saved searches (synced)'}
              </p>
              <ul className="flex flex-wrap gap-2">
                {savedSearches.map((saved) => (
                  <li
                    key={saved.id}
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-2 px-2.5 py-1 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setInput(saved.query);
                        setShowSuggestions(false);
                      }}
                      className="font-medium text-text hover:text-primary"
                    >
                      {saved.query}
                    </button>
                    {saved.alertEnabled ? (
                      <Badge tone="green">{bn ? 'অ্যালার্ট' : 'Alert'}</Badge>
                    ) : null}
                    <button
                      type="button"
                      aria-label={
                        saved.alertEnabled
                          ? bn
                            ? 'অ্যালার্ট বন্ধ করুন'
                            : 'Disable new-match alert'
                          : bn
                            ? 'নতুন ফলাফলে অ্যালার্ট চালু করুন'
                            : 'Alert me on new matches'
                      }
                      onClick={() => {
                        void handleToggleAlert(saved);
                      }}
                      className="p-0.5 text-muted hover:text-primary"
                    >
                      {saved.alertEnabled ? (
                        <Bell size={12} aria-hidden="true" />
                      ) : (
                        <BellOff size={12} aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      aria-label={bn ? 'সংরক্ষিত অনুসন্ধান মুছুন' : 'Delete saved search'}
                      onClick={() => {
                        void handleDeleteSaved(saved.id);
                      }}
                      className="p-0.5 text-muted hover:text-danger-text"
                    >
                      <Trash2 size={12} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {showSuggestions && suggestions.length > 0 && input.trim().length >= 2 ? (
            <ul
              role="listbox"
              aria-label={t('search.suggestions')}
              className="mt-2 divide-y divide-border/70 rounded-xl border border-border bg-bg shadow-raised"
            >
              {suggestions.slice(0, 6).map((item) => {
                const target = resultPath({
                  kind: item.kind,
                  id: item.id,
                  slug: item.slug,
                  title: item.title,
                  subtitle: item.subtitle,
                  imageUrl: item.imageUrl,
                  rank: 0,
                  createdAt: '',
                  verifiedUntil: null,
                });
                return (
                  <li key={`${item.kind}-${item.id}-${item.slug}`}>
                    <button
                      type="button"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        setShowSuggestions(false);
                        void navigate(target);
                      }}
                      className="fab-tap flex w-full items-center gap-3 px-3 py-2 text-start hover:bg-surface-2"
                    >
                      <Avatar src={item.imageUrl} name={item.title} size="xs" />
                      <span className="min-w-0 flex-1">
                        <span className="fab-truncate block text-sm font-medium">{item.title}</span>
                        {item.subtitle.length > 0 ? (
                          <span className="fab-truncate block text-xs text-muted">
                            {item.subtitle}
                          </span>
                        ) : null}
                      </span>
                      <Badge tone="neutral">{t(`search.kinds.${item.kind}`)}</Badge>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </Card>

        <AdSlot
          placement="search"
          topic={state.text.trim().length > 0 ? state.text.trim() : undefined}
          topics={
            state.text.trim().length > 0
              ? state.text
                  .trim()
                  .split(/[\s,/]+/)
                  .filter(Boolean)
              : undefined
          }
          slotIndex={0}
          slotContext="search_results"
          className="mt-4"
        />

        <div className="mt-4">
          <Tabs
            items={tabs}
            activeId={kind ?? 'all'}
            onChange={(value) => {
              setKind(value === 'all' ? null : (value as SearchKind));
            }}
            label={t('search.filterLabel')}
          />
        </div>

        {trending.terms.length > 0 && state.text.length === 0 ? (
          <section className="mt-8" aria-labelledby="trending">
            <h2 id="trending" className="flex items-center gap-2 text-sm font-semibold">
              <TrendingUp size={16} aria-hidden="true" />
              {t('search.trending')}
            </h2>
            <p className="mt-1 text-xs text-muted">{t('search.trendingHint')}</p>
            <ul className="mt-2 flex flex-wrap gap-1">
              {trending.terms.map((item) => (
                <li key={item.term}>
                  <Chip
                    onClick={() => {
                      setInput(item.term);
                    }}
                  >
                    {item.term}
                  </Chip>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </>
  );
}
