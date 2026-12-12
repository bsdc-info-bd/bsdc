import { Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { SpatialCard3D } from '@/design-system';
import {
  computeProfileCompleteness,
  type ProfileCompletenessInput,
} from '@/lib/suggestions/smart-suggestions';

interface ProfileCompletenessCardProps {
  profile: ProfileCompletenessInput;
  editHref?: string;
}

/**
 * 3D elevated profile completeness meter card highlighting the single next
 * highest-impact action for the signed-in member.
 */
export function ProfileCompletenessCard({
  profile,
  editHref = '/settings',
}: ProfileCompletenessCardProps) {
  const { i18n } = useTranslation();
  const isBn = i18n.language === 'bn';
  const result = computeProfileCompleteness(profile);

  if (result.scorePct >= 100) return null;

  const r = 20;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - result.scorePct / 100);

  return (
    <SpatialCard3D className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
      <div className="flex items-center gap-3.5">
        <div className="relative flex h-12 w-12 shrink-0 items-center justify-center">
          <svg className="h-12 w-12 -rotate-90" viewBox="0 0 48 48" aria-hidden="true">
            <circle
              cx="24"
              cy="24"
              r={r}
              fill="none"
              stroke="currentColor"
              className="text-muted/30"
              strokeWidth="4"
            />
            <circle
              cx="24"
              cy="24"
              r={r}
              fill="none"
              stroke="currentColor"
              className="text-primary transition-all duration-500"
              strokeWidth="4"
              strokeDasharray={c}
              strokeDashoffset={offset}
              strokeLinecap="round"
            />
          </svg>
          <span className="absolute text-[11px] font-bold">{result.scorePct}%</span>
        </div>

        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1 text-xs font-semibold text-muted">
            <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            {isBn ? 'প্রোফাইল সম্পূর্ণতা' : 'Profile completeness'}
          </p>
          {result.nextStep ? (
            <p className="mt-0.5 truncate text-sm font-medium text-text">
              {isBn ? result.nextStep.labelBn : result.nextStep.labelEn}
            </p>
          ) : null}
        </div>

        <Link
          to={editHref}
          className="shrink-0 rounded-xl bg-primary px-3 py-1.5 text-xs font-semibold text-on-primary shadow-sm transition hover:bg-primary-hover"
        >
          {isBn ? 'সম্পূর্ণ করুন' : 'Complete'}
        </Link>
      </div>
    </SpatialCard3D>
  );
}
export default ProfileCompletenessCard;
