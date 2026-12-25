import { Bot, Send, ShieldCheck, Sparkles, User } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { SuggestionCards } from '@/components/member-insights/SuggestionCards';
import { Seo } from '@/components/seo/Seo';
import { Alert, Button, Card, EmptyState, PageSkeleton } from '@/design-system';
import { useMemberInsights } from '@/hooks/use-member-insights';
import { answerMiniAi, MINI_AI_QUICK_PROMPTS } from '@/lib/mini-ai/engine';
import {
  localizedText,
  type InsightLanguage,
  type LocalizedText,
} from '@/lib/member-insights/types';
import { ROUTES } from '@/lib/site';
import { useAuthStore } from '@/store/auth-store';

interface ChatMessage {
  id: number;
  role: 'member' | 'assistant';
  text: LocalizedText;
  url?: string;
}

/** A finished local assistant surface; no network AI endpoint is involved. */
export default function MiniAIPage() {
  const { t, i18n } = useTranslation();
  const language: InsightLanguage = i18n.language === 'en' ? 'en' : 'bn';
  const signedIn = useAuthStore((state) => state.status === 'authenticated');
  const insightsQuery = useMemberInsights();
  const insights = insightsQuery.data ?? null;
  const miniAiAvailable = insights !== null && insights.miniAiEnabled;
  const miniAiDisabled = insights !== null && !insights.miniAiEnabled;
  const [input, setInput] = useState('');
  const [nextId, setNextId] = useState(2);
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 1,
      role: 'assistant',
      text: {
        en: i18n.getResource('en', 'translation', 'miniAi.welcome') as string,
        bn: i18n.getResource('bn', 'translation', 'miniAi.welcome') as string,
      },
    },
  ]);

  useEffect(() => {
    setMessages((current) => {
      if (current.length !== 1 || current[0]?.role !== 'assistant') return current;
      return [
        {
          ...current[0],
          text: {
            en: i18n.getResource('en', 'translation', 'miniAi.welcome') as string,
            bn: i18n.getResource('bn', 'translation', 'miniAi.welcome') as string,
          },
        },
      ];
    });
  }, [i18n]);

  function send(prompt: string): void {
    const clean = prompt.trim().slice(0, 500);
    if (!clean || !miniAiAvailable || insightsQuery.isPending) return;
    const answer = answerMiniAi(clean, language, insights);
    setMessages((current) => [
      ...current,
      { id: nextId, role: 'member', text: { en: clean, bn: clean } },
      {
        id: nextId + 1,
        role: 'assistant',
        text: answer.text,
        ...(answer.url ? { url: answer.url } : {}),
      },
    ]);
    setNextId((value) => value + 2);
    setInput('');
  }

  function submit(event: FormEvent): void {
    event.preventDefault();
    send(input);
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
      <Seo
        title={`${t('miniAi.title')} — ${t('common.brand')}`}
        description={t('miniAi.metaDescription')}
        path={ROUTES.miniAi}
        noindex
      />
      <header className="mb-6">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-green-700 px-3 py-1 text-xs font-semibold text-white">
            <Sparkles size={14} aria-hidden="true" />
            {t('miniAi.localBadge')}
          </span>
          <Link
            to={ROUTES.streak}
            className="text-sm font-semibold text-green-700 underline underline-offset-4"
          >
            {t('streak.openMiniAi')}
          </Link>
        </div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t('miniAi.title')}</h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-muted">{t('miniAi.subtitle')}</p>
        <p className="mt-3 max-w-3xl rounded-xl border border-green-700/20 bg-green-700/5 p-3 text-sm leading-6 text-green-900">
          {t('miniAi.localDescription')}
        </p>
      </header>

      {!signedIn ? (
        <EmptyState
          icon={<Bot size={26} />}
          title={t('miniAi.title')}
          description={t('streak.signIn')}
        />
      ) : insights === null ? (
        insightsQuery.isPending ? (
          <PageSkeleton label={t('common.loading')} />
        ) : (
          <Alert tone="danger" title={t('miniAi.error')}>
            <Button variant="outline" size="sm" onClick={() => void insightsQuery.refetch()}>
              {t('miniAi.retry')}
            </Button>
          </Alert>
        )
      ) : miniAiDisabled ? (
        <EmptyState
          icon={<Bot size={26} />}
          title={t('miniAi.disabledTitle')}
          description={t('miniAi.disabledBody')}
          action={
            <Link
              to={ROUTES.streak}
              className="inline-flex min-h-11 items-center rounded-xl bg-green-700 px-4 py-2 text-sm font-semibold text-white"
            >
              {t('miniAi.openPreferences')}
            </Link>
          }
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
          <Card
            as="section"
            aria-labelledby="mini-ai-chat-title"
            className="flex min-h-[34rem] flex-col"
          >
            <div className="mb-4 flex items-center justify-between gap-3 border-b border-border pb-4">
              <div className="flex items-center gap-2">
                <span className="inline-flex size-9 items-center justify-center rounded-full bg-green-700 text-white">
                  <Bot size={19} aria-hidden="true" />
                </span>
                <div>
                  <h2 id="mini-ai-chat-title" className="font-semibold">
                    {t('miniAi.chatTitle')}
                  </h2>
                  <p className="text-xs text-muted">{t('miniAi.source')}</p>
                </div>
              </div>
              <ShieldCheck
                size={20}
                className="text-green-700"
                aria-label={t('miniAi.localBadge')}
              />
            </div>

            {insightsQuery.isError ? (
              <Alert tone="danger" title={t('miniAi.error')} className="mb-3">
                <Button variant="outline" size="sm" onClick={() => void insightsQuery.refetch()}>
                  {t('miniAi.retry')}
                </Button>
              </Alert>
            ) : null}
            {insightsQuery.isPending ? <PageSkeleton label={t('common.loading')} /> : null}

            <div
              className="max-h-[30rem] min-h-64 flex-1 space-y-3 overflow-y-auto rounded-xl bg-surface-2/60 p-3"
              aria-live="polite"
              aria-label={t('miniAi.chatTitle')}
            >
              {messages.map((message) => (
                <div
                  key={message.id}
                  className={`flex items-start gap-2 ${message.role === 'member' ? 'flex-row-reverse' : ''}`}
                >
                  <span
                    className={`inline-flex size-8 shrink-0 items-center justify-center rounded-full ${message.role === 'assistant' ? 'bg-green-700 text-white' : 'bg-surface text-green-800 ring-1 ring-border'}`}
                  >
                    {message.role === 'assistant' ? (
                      <Bot size={16} aria-hidden="true" />
                    ) : (
                      <User size={16} aria-hidden="true" />
                    )}
                  </span>
                  <div
                    className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-6 ${message.role === 'assistant' ? 'rounded-tl-sm border border-border bg-surface text-text' : 'rounded-tr-sm bg-green-700 text-white'}`}
                  >
                    <p>{localizedText(message.text, language)}</p>
                    {message.url ? (
                      <Link
                        to={message.url}
                        className={`mt-2 inline-block text-xs font-semibold underline underline-offset-4 ${message.role === 'assistant' ? 'text-green-700' : 'text-white'}`}
                      >
                        {t('common.open')}
                      </Link>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-3 flex flex-wrap gap-2" aria-label={t('miniAi.quickPrompts')}>
              {MINI_AI_QUICK_PROMPTS.map((prompt) => (
                <button
                  key={prompt.id}
                  type="button"
                  disabled={!miniAiAvailable}
                  onClick={() => send(prompt.prompt)}
                  className="min-h-9 rounded-full border border-green-700/25 bg-surface px-3 py-1.5 text-xs font-medium text-green-800 transition hover:bg-green-700/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700"
                >
                  {localizedText(prompt.label, language)}
                </button>
              ))}
            </div>
            <form onSubmit={submit} className="mt-3 flex items-end gap-2">
              <label htmlFor="mini-ai-message" className="sr-only">
                {t('miniAi.chatPlaceholder')}
              </label>
              <textarea
                id="mini-ai-message"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    send(input);
                  }
                }}
                rows={2}
                maxLength={500}
                placeholder={t('miniAi.chatPlaceholder')}
                className="min-h-12 flex-1 resize-none rounded-xl border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700"
              />
              <Button
                type="submit"
                size="md"
                disabled={!input.trim() || !miniAiAvailable}
                aria-label={t('miniAi.send')}
              >
                <Send size={17} aria-hidden="true" />
                <span className="hidden sm:inline">{t('miniAi.send')}</span>
              </Button>
            </form>
            <p className="mt-3 text-xs leading-5 text-muted">{t('miniAi.disclaimer')}</p>
          </Card>

          <div className="space-y-6">
            <Card className="flex items-start gap-3">
              <ShieldCheck
                size={23}
                className="mt-0.5 shrink-0 text-green-700"
                aria-hidden="true"
              />
              <div>
                <h2 className="font-semibold">{t('miniAi.localBadge')}</h2>
                <p className="mt-1 text-sm leading-6 text-muted">{t('miniAi.localDescription')}</p>
              </div>
            </Card>
            {insightsQuery.isPending ? <PageSkeleton label={t('common.loading')} /> : null}
            <SuggestionCards
              insights={insights}
              language={language}
              title={t('miniAi.guidanceTitle')}
            />
          </div>
        </div>
      )}
    </div>
  );
}
