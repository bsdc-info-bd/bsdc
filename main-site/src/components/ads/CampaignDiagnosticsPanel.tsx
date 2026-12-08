import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Alert, Badge, Button, ProgressBar, SelectField, TextField } from '@/design-system';
import { useAdDiagnostics, useUpdateAdCampaignSettings } from '@/hooks/use-ads';
import {
  AD_PLACEMENTS,
  type AdAbRotation,
  type AdBiddingStrategy,
  type AdObjective,
  type AdPacingMode,
  type AdPlacement,
} from '@/lib/ads/ads-types';
import { formatNumber } from '@/lib/format';
import { formatTaka, type Language } from '@/lib/mk/mk-logic';
import { dataErrorKey } from '@/lib/supabase/errors';

interface CampaignDiagnosticsPanelProps {
  campaignId: string;
  canOptimize: boolean;
}

function parseCsvTags(raw: string, max: number): string[] {
  return [
    ...new Set(
      raw
        .split(/[,،\n]+/)
        .map((item) => item.trim())
        .filter((item) => item.length > 0),
    ),
  ].slice(0, max);
}

/**
 * Live Delivery Health Diagnostics & Algorithmic Optimization Panel (`0207`).
 * Calls `ad_delivery_diagnostics` to explain exactly why a campaign is or isn't
 * showing across Article, Feed, Shop, Sidebar, and Search slots, and calls
 * `ad_update_campaign_settings` for instant 1-click tuning.
 */
export function CampaignDiagnosticsPanel({
  campaignId,
  canOptimize,
}: CampaignDiagnosticsPanelProps) {
  const { t, i18n } = useTranslation();
  const language: Language = i18n.language === 'bn' ? 'bn' : 'en';
  const bn = language === 'bn';
  const diag = useAdDiagnostics(campaignId);
  const updater = useUpdateAdCampaignSettings();

  const [editing, setEditing] = useState(false);
  const [autoPlacements, setAutoPlacements] = useState(false);
  const [extraPlacements, setExtraPlacements] = useState<AdPlacement[]>([]);
  const [objective, setObjective] = useState<AdObjective>('traffic');
  const [bidding, setBidding] = useState<AdBiddingStrategy>('auto_ecpm');
  const [pacing, setPacing] = useState<AdPacingMode>('even');
  const [abRotation, setAbRotation] = useState<AdAbRotation>('bandit');
  const [freqCap, setFreqCap] = useState('8');
  const [targetLang, setTargetLang] = useState<'any' | 'bn' | 'en'>('any');
  const [citiesText, setCitiesText] = useState('');
  const [topicsText, setTopicsText] = useState('');
  const [utm, setUtm] = useState('');

  useEffect(() => {
    const d = diag.data;
    if (!d) return;
    setAutoPlacements(d.autoPlacements);
    setExtraPlacements(d.coveredPlacements);
    setObjective(d.objective);
    setBidding(d.biddingStrategy);
    setPacing(d.pacingMode);
    setAbRotation(d.abRotation);
    setFreqCap(String(d.freqCapDaily));
    setTargetLang(d.targetLanguage);
    setCitiesText(d.targetCities.join(', '));
    setTopicsText(d.targetTopics.join(', '));
    setUtm(d.utmCampaign);
  }, [diag.data]);

  if (diag.isLoading) {
    return (
      <div className="mb-4 rounded-xl border border-border bg-surface-2 p-3 text-xs text-muted">
        {bn ? 'ডেলিভারি ডায়াগনস্টিক্স লোড হচ্ছে…' : 'Loading live delivery diagnostics…'}
      </div>
    );
  }

  if (diag.isError || !diag.data) return null;

  const d = diag.data;
  const verdictTone =
    d.statusVerdict === 'delivering'
      ? 'green'
      : d.statusVerdict === 'blocked'
        ? 'danger'
        : d.statusVerdict === 'limited'
          ? 'warn'
          : 'neutral';

  async function saveSettings(): Promise<void> {
    const parsedCap = Math.max(1, Math.min(50, Math.round(Number(freqCap) || 8)));
    const cleanUtm = utm
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 64);
    try {
      await updater.mutateAsync({
        campaignId,
        patch: {
          objective,
          bidding_strategy: bidding,
          pacing_mode: pacing,
          auto_placements: autoPlacements,
          additional_placements: extraPlacements,
          freq_cap_daily: parsedCap,
          ab_rotation: abRotation,
          target_language: targetLang,
          target_cities: parseCsvTags(citiesText, 15),
          target_topics: parseCsvTags(topicsText, 20),
          utm_campaign: cleanUtm,
        },
      });
      toast.success(bn ? 'অ্যাড অপ্টিমাইজেশন সংরক্ষিত হয়েছে' : 'Ad delivery settings updated');
      setEditing(false);
    } catch (error) {
      toast.error(t(dataErrorKey(error)));
    }
  }

  async function quickEnableAutoPlacements(): Promise<void> {
    try {
      await updater.mutateAsync({
        campaignId,
        patch: {
          auto_placements: true,
          additional_placements: [...AD_PLACEMENTS],
        },
      });
      toast.success(
        bn
          ? 'স্মার্ট মাল্টি-প্লেসমেন্ট চালু হয়েছে — আর্টিকেল, ফিড ও শপে বিজ্ঞাপন চলবে'
          : 'Smart Auto-Placements enabled across Article, Feed, Shop, Sidebar & Search',
      );
    } catch (error) {
      toast.error(t(dataErrorKey(error)));
    }
  }

  function togglePlacement(place: AdPlacement): void {
    setExtraPlacements((prev) =>
      prev.includes(place) ? prev.filter((item) => item !== place) : [...prev, place],
    );
  }

  return (
    <section
      aria-label={bn ? 'ডেলিভারি হেলথ ও অ্যালগরিদমিক অপ্টিমাইজেশন' : 'Delivery health & optimizer'}
      className="mb-5 space-y-3 rounded-xl border border-border bg-surface-2 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity size={16} className="text-primary" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-text">
            {bn ? 'লাইভ ডেলিভারি হেলথ ও অকশন ইঞ্জিন' : 'Live Delivery Health & Auction Engine'}
          </h3>
          <Badge tone={verdictTone}>{d.statusVerdict.toUpperCase()}</Badge>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {canOptimize && !d.autoPlacements ? (
            <Button
              size="sm"
              variant="secondary"
              loading={updater.isPending}
              iconStart={<Sparkles size={14} />}
              onClick={() => void quickEnableAutoPlacements()}
            >
              {bn ? 'সব প্লেসমেন্টে চালু করুন' : 'Enable Auto-Placements'}
            </Button>
          ) : null}
          {canOptimize ? (
            <Button
              size="sm"
              variant="ghost"
              iconStart={<SlidersHorizontal size={14} />}
              onClick={() => setEditing((prev) => !prev)}
            >
              {editing
                ? bn
                  ? 'বন্ধ করুন'
                  : 'Close optimizer'
                : bn
                  ? 'অপ্টিমাইজ করুন'
                  : 'Tune delivery'}
            </Button>
          ) : null}
        </div>
      </div>

      <ProgressBar
        value={d.healthScore}
        label={
          bn
            ? `ডেলিভারি হেলথ স্কোর: ${formatNumber(d.healthScore, language)}/১০০`
            : `Delivery health score: ${d.healthScore}/100`
        }
      />

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-lg border border-border bg-surface p-2">
          <p className="text-[11px] text-muted">{bn ? 'কোয়ালিটি স্কোর' : 'Quality score'}</p>
          <p className="text-sm font-semibold text-text">{d.avgQualityScore}/100</p>
        </div>
        <div className="rounded-lg border border-border bg-surface p-2">
          <p className="text-[11px] text-muted">{bn ? 'কার্যকর eCPM' : 'Effective eCPM'}</p>
          <p className="text-sm font-semibold text-text">
            {formatTaka(d.effectiveEcpmPoisha, language)}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-surface p-2">
          <p className="text-[11px] text-muted">{bn ? 'অনুমিত pCTR' : 'Predicted CTR'}</p>
          <p className="text-sm font-semibold text-text">{(d.predictedCtrBps / 100).toFixed(2)}%</p>
        </div>
        <div className="rounded-lg border border-border bg-surface p-2">
          <p className="text-[11px] text-muted">
            {bn ? '২৪ ঘণ্টা ভিউ / হাইড' : '24h imps / hides'}
          </p>
          <p className="text-sm font-semibold text-text">
            {formatNumber(d.impressions24h, language)} / {formatNumber(d.hidesTotal, language)}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="font-medium text-muted">
          {bn ? 'সক্রিয় প্লেসমেন্ট:' : 'Active placements:'}
        </span>
        {AD_PLACEMENTS.map((place) => {
          const active = d.autoPlacements || d.coveredPlacements.includes(place);
          return (
            <span
              key={place}
              className={
                active
                  ? 'rounded-full bg-primary/15 px-2 py-0.5 font-medium text-primary'
                  : 'rounded-full bg-surface px-2 py-0.5 text-muted line-through'
              }
            >
              {place}
            </span>
          );
        })}
        {d.autoPlacements ? (
          <Badge tone="green">{bn ? 'স্মার্ট অটো' : 'Advantage+ Auto'}</Badge>
        ) : null}
        {d.spamRejections24h > 0 ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-muted">
            <ShieldAlert size={12} aria-hidden="true" />
            {d.spamRejections24h} {bn ? 'স্প্যাম ক্লিক ব্লকড' : 'spam clicks blocked'}
          </span>
        ) : null}
      </div>

      <ul className="grid gap-1 text-xs">
        {d.checks.map((item) => (
          <li key={item.code} className="flex items-center gap-1.5 text-text">
            {item.level === 'pass' ? (
              <CheckCircle2 size={13} className="shrink-0 text-primary" aria-hidden="true" />
            ) : item.level === 'fail' ? (
              <XCircle size={13} className="shrink-0 text-danger" aria-hidden="true" />
            ) : (
              <AlertTriangle size={13} className="shrink-0 text-muted" aria-hidden="true" />
            )}
            <span>{item.label}</span>
          </li>
        ))}
      </ul>

      {d.recommendations.length > 0 ? (
        <Alert tone="info" title={bn ? 'অ্যালগরিদমিক পরামর্শ' : 'Optimization recommendations'}>
          <ul className="mt-1 list-disc space-y-0.5 ps-4 text-xs">
            {d.recommendations.map((rec) => (
              <li key={rec}>{rec}</li>
            ))}
          </ul>
        </Alert>
      ) : null}

      {editing && canOptimize ? (
        <div className="space-y-3 rounded-xl border border-border bg-surface p-3">
          <div className="flex items-start gap-2 text-sm">
            <input
              id={`auto-place-${campaignId}`}
              type="checkbox"
              checked={autoPlacements}
              onChange={(event) => setAutoPlacements(event.target.checked)}
              className="mt-1 accent-primary"
            />
            <label htmlFor={`auto-place-${campaignId}`} className="cursor-pointer">
              <span className="block font-semibold text-text">
                {bn
                  ? 'Advantage+ স্মার্ট অটো-প্লেসমেন্ট (প্রস্তাবিত)'
                  : 'Advantage+ Smart Auto-Placements (Recommended)'}
              </span>
              <span className="text-xs text-muted">
                {bn
                  ? 'আর্টিকেল, ফিড, শপ, সাইডবার এবং সার্চ — সব জায়গার সেরা স্লটে স্বয়ংক্রিয়ভাবে বিজ্ঞাপন দেখাবে।'
                  : 'Automatically delivers across Article, Feed, Shop, Sidebar & Search for maximum fill and ROI.'}
              </span>
            </label>
          </div>

          {!autoPlacements ? (
            <div className="flex flex-wrap gap-2">
              {AD_PLACEMENTS.map((place) => (
                <label
                  key={place}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2.5 py-1 text-xs font-medium"
                >
                  <input
                    type="checkbox"
                    checked={extraPlacements.includes(place)}
                    onChange={() => togglePlacement(place)}
                    className="accent-primary"
                  />
                  {place}
                </label>
              ))}
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <SelectField
              label={bn ? 'ক্যাম্পেইনের লক্ষ্য' : 'Campaign objective'}
              value={objective}
              onChange={(event) => setObjective(event.target.value as AdObjective)}
              options={[
                { value: 'traffic', label: bn ? 'ট্রাফিক / ভিজিট' : 'Traffic' },
                { value: 'awareness', label: bn ? 'ব্র্যান্ড সচেতনতা' : 'Awareness' },
                { value: 'engagement', label: bn ? 'এনগেজমেন্ট' : 'Engagement' },
                { value: 'conversions', label: bn ? 'কনভার্সন / লিড' : 'Conversions' },
                { value: 'app_installs', label: bn ? 'অ্যাপ ইনস্টল' : 'App installs' },
              ]}
            />
            <SelectField
              label={bn ? 'বিডিং কৌশল' : 'Bidding strategy'}
              value={bidding}
              onChange={(event) => setBidding(event.target.value as AdBiddingStrategy)}
              options={[
                { value: 'auto_ecpm', label: bn ? 'স্মার্ট অটো eCPM' : 'Auto eCPM Auction' },
                { value: 'maximize_clicks', label: bn ? 'সর্বাধিক ক্লিক' : 'Maximize clicks' },
                { value: 'target_cpc', label: bn ? 'টার্গেট CPC' : 'Target CPC' },
                { value: 'manual', label: bn ? 'ম্যানুয়াল বিড' : 'Manual bid' },
              ]}
            />
            <SelectField
              label={bn ? 'বাজেট পেসিং' : 'Daily pacing mode'}
              value={pacing}
              onChange={(event) => setPacing(event.target.value as AdPacingMode)}
              options={[
                { value: 'even', label: bn ? 'সুষম (সারাদিন PID)' : 'Even (24h PID smooth)' },
                { value: 'accelerated', label: bn ? 'দ্রুত ডেলিভারি' : 'Accelerated' },
              ]}
            />
            <SelectField
              label={bn ? 'A/B ক্রিয়েটিভ রোটেশন' : 'A/B rotation'}
              value={abRotation}
              onChange={(event) => setAbRotation(event.target.value as AdAbRotation)}
              options={[
                {
                  value: 'bandit',
                  label: bn ? 'মাল্টি-আর্মড ব্যান্ডিট (AI)' : 'Multi-armed bandit',
                },
                { value: 'even', label: bn ? 'সমান রোটেশন' : 'Even split' },
                { value: 'weighted', label: bn ? 'ওয়েইটেড' : 'Weighted' },
              ]}
            />
            <SelectField
              label={bn ? 'দর্শকের ভাষা' : 'Audience language'}
              value={targetLang}
              onChange={(event) => setTargetLang(event.target.value as 'any' | 'bn' | 'en')}
              options={[
                { value: 'any', label: bn ? 'যেকোনো (বাংলা + ইংরেজি)' : 'Any (Bangla + English)' },
                { value: 'bn', label: bn ? 'বাংলা' : 'Bangla' },
                { value: 'en', label: bn ? 'ইংরেজি' : 'English' },
              ]}
            />
            <TextField
              label={bn ? 'দৈনিক ফ্রিকোয়েন্সি ক্যাপ (১–৫০)' : 'Daily frequency cap (1–50)'}
              inputMode="numeric"
              value={freqCap}
              onChange={(event) => setFreqCap(event.target.value)}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <TextField
              label={bn ? 'টার্গেট শহর (কমা দিয়ে)' : 'Target cities (comma-separated)'}
              value={citiesText}
              placeholder="Dhaka, Sylhet, Chattogram"
              onChange={(event) => setCitiesText(event.target.value)}
            />
            <TextField
              label={bn ? 'টার্গেট টপিক / ট্যাগ' : 'Target topics / tags'}
              value={topicsText}
              placeholder="react, kotlin, ai, jobs"
              onChange={(event) => setTopicsText(event.target.value)}
            />
          </div>

          <TextField
            label={bn ? 'UTM ক্যাম্পেইন ট্যাগ (ঐচ্ছিক)' : 'UTM campaign tag (optional)'}
            value={utm}
            placeholder="launch_2026"
            onChange={(event) => setUtm(event.target.value)}
          />

          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              {bn ? 'বাতিল' : 'Cancel'}
            </Button>
            <Button size="sm" loading={updater.isPending} onClick={() => void saveSettings()}>
              {bn ? 'সেটিংস সংরক্ষণ' : 'Save optimization'}
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
