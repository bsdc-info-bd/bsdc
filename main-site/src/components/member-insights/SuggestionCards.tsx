import { ArrowRight, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Card } from '@/design-system';
import {
  localizedText,
  type InsightLanguage,
  type MemberInsights,
} from '@/lib/member-insights/types';

export function SuggestionCards({
  insights,
  language,
  title,
}: {
  insights: MemberInsights | null;
  language: InsightLanguage;
  title: string;
}) {
  const { t } = useTranslation();
  // A missing preference snapshot is not an empty, enabled guidance state.
  // Render nothing until the member's insights have loaded successfully.
  if (!insights || !insights.miniAiEnabled) return null;
  const suggestions = insights.suggestions;
  return (
    <section aria-labelledby="mini-ai-suggestions">
      <div className="mb-3 flex items-center gap-2">
        <Sparkles size={18} className="text-green-700" aria-hidden="true" />
        <h2 id="mini-ai-suggestions" className="text-lg font-semibold">
          {title}
        </h2>
      </div>
      {suggestions.length === 0 ? (
        <Card className="text-sm text-muted">{t('miniAi.guidanceEmpty')}</Card>
      ) : (
        <ul className="grid gap-3 md:grid-cols-3">
          {suggestions.map((item) => (
            <li key={item.key}>
              <Card as="article" className="flex h-full flex-col gap-3">
                <div>
                  <h3 className="font-semibold text-text">{localizedText(item.title, language)}</h3>
                  <p className="mt-1 text-sm leading-6 text-muted">
                    {localizedText(item.body, language)}
                  </p>
                </div>
                <Link
                  to={item.url}
                  className="mt-auto inline-flex items-center gap-1 text-sm font-semibold text-green-700 underline decoration-green-700/30 underline-offset-4 hover:decoration-green-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700"
                >
                  {t('common.open')}
                  <ArrowRight size={15} aria-hidden="true" />
                </Link>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
