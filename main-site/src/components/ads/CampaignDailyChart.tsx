import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/design-system';

export interface DailyMetricPoint {
  readonly day: string;
  readonly impressions: number;
  readonly clicks: number;
  readonly spend: number;
}

type MetricKey = 'impressions' | 'clicks' | 'spend';

export interface CampaignDailyChartProps {
  readonly days: readonly DailyMetricPoint[];
}

/**
 * Accessible animated daily analytics bar chart for Self-Service Ads (`campaign_daily`).
 * Uses purely semantic design tokens (zero raw hex literals) for Light/Dark/High-Contrast parity.
 */
export function CampaignDailyChart({ days }: CampaignDailyChartProps) {
  const { i18n } = useTranslation();
  const bn = i18n.language === 'bn';
  const [metric, setMetric] = useState<MetricKey>('impressions');

  if (days.length === 0) return null;

  const series = days.slice(-14);
  const peak = Math.max(1, ...series.map((d) => d[metric]));
  const totalImpressions = series.reduce((acc, d) => acc + d.impressions, 0);
  const totalClicks = series.reduce((acc, d) => acc + d.clicks, 0);
  const ctr = totalImpressions > 0 ? ((totalClicks / totalImpressions) * 100).toFixed(2) : '0.00';

  const tabs: ReadonlyArray<{ id: MetricKey; label: string }> = [
    { id: 'impressions', label: bn ? 'ইমপ্রেশন' : 'Impressions' },
    { id: 'clicks', label: bn ? 'ক্লিক' : 'Clicks' },
    { id: 'spend', label: bn ? 'খরচ (৳)' : 'Spend (৳)' },
  ];

  return (
    <div className="space-y-3 rounded-xl border border-border bg-surface-2 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Daily metric">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMetric(tab.id)}
              className={
                metric === tab.id
                  ? 'rounded-full border border-primary bg-primary px-2.5 py-0.5 text-xs font-semibold text-on-primary'
                  : 'rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs font-medium text-text hover:border-primary'
              }
            >
              {tab.label}
            </button>
          ))}
        </div>
        <Badge tone="green">CTR {ctr}%</Badge>
      </div>

      <div
        className="flex h-28 items-end gap-1.5 overflow-x-auto pt-2"
        role="img"
        aria-label={
          bn ? 'দৈনিক বিজ্ঞাপন পারফরম্যান্স চার্ট' : 'Daily campaign performance bar chart'
        }
      >
        {series.map((point) => {
          const val = point[metric];
          const pct = Math.max(6, Math.round((val / peak) * 100));
          const display = metric === 'spend' ? `৳${(val / 100).toFixed(0)}` : String(val);
          return (
            <div key={point.day} className="flex min-w-[20px] flex-1 flex-col items-center gap-1">
              <div
                title={`${point.day}: ${display}`}
                style={{ height: `${pct}%` }}
                className="w-full rounded-t-md bg-primary transition-all duration-300"
              />
              <span className="text-xs text-muted">{point.day.slice(8, 10)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
