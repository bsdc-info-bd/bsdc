import {
  ArrowUpRight,
  BookOpen,
  Minus,
  Newspaper,
  Plus,
  ShieldCheck,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AdSlot } from '@/components/ads/AdSlot';
import { Seo } from '@/components/seo/Seo';
import { ShareLinkButton } from '@/components/share/ShareLinkButton';
import { Badge, Button, Card, SectionHeading } from '@/design-system';
import { ROUTES, SITE } from '@/lib/site';

const NEWS_ORIGIN = 'https://news.bsdc.info.bd';

interface NewsDeskLink {
  readonly slug: string;
  readonly path: string;
  readonly titleEn: string;
  readonly titleBn: string;
  readonly summaryEn: string;
  readonly summaryBn: string;
}

const NEWS_DESKS: readonly NewsDeskLink[] = [
  {
    slug: 'latest',
    path: '/',
    titleEn: 'Front Page & Breaking Releases',
    titleBn: 'প্রথম পাতা ও সর্বশেষ সংবাদ',
    summaryEn: 'Ecosystem dispatches, engineering notes, and verified BSDC community updates.',
    summaryBn: 'ইকোসিস্টেম সংবাদ, ইঞ্জিনিয়ারিং নোট এবং যাচাইকৃত BSDC কমিউনিটি আপডেট।',
  },
  {
    slug: 'engineering',
    path: '/category/engineering',
    titleEn: 'Engineering & Open Source',
    titleBn: 'ইঞ্জিনিয়ারিং ও ওপেন সোর্স',
    summaryEn: 'Deep dives on backend reliability, TypeScript, Kotlin, security, and local OSS.',
    summaryBn: 'ব্যাকএন্ড রিলায়েবিলিটি, টাইপস্ক্রিপ্ট, কটলিন, সিকিউরিটি ও দেশীয় ওপেন সোর্স।',
  },
  {
    slug: 'community',
    path: '/category/community',
    titleEn: 'Community, Meetups & Events',
    titleBn: 'কমিউনিটি, মিটআপ ও ইভেন্ট',
    summaryEn: 'Highlights from developer chapters across Dhaka, Sylhet, Chattogram, and beyond.',
    summaryBn: 'ঢাকা, সিলেট, চট্টগ্রামসহ সারাদেশের ডেভেলপার চ্যাপ্টারগুলোর আয়োজন।',
  },
  {
    slug: 'careers',
    path: '/category/careers',
    titleEn: 'Careers & Tech Economy',
    titleBn: 'ক্যারিয়ার ও টেক অর্থনীতি',
    summaryEn: 'Hiring trends, engineering salaries in Bangladesh, and practical interview guides.',
    summaryBn: 'বাংলাদেশের টেক নিয়োগ প্রবণতা, বেতন কাঠামো ও ইন্টারভিউ গাইড।',
  },
];

/**
 * Origin-isolated Smart News Reader Hub (`/news`) matching Android `NewsReaderScreen.kt`
 * for `news.bsdc.info.bd`. Never executes cross-origin scripts or injects member tokens;
 * opens articles directly on `https://news.bsdc.info.bd` with `rel="noopener noreferrer"`.
 */
export default function NewsHubPage() {
  const { i18n } = useTranslation();
  const bn = i18n.language === 'bn';
  const [fontScale, setFontScale] = useState<number>(100);
  const [relaxedLeading, setRelaxedLeading] = useState(true);

  const scaleStep = (delta: number) => {
    setFontScale((prev) => Math.max(85, Math.min(130, prev + delta)));
  };

  return (
    <>
      <Seo
        title={bn ? 'BSDC নিউজ রিডার হাব' : 'BSDC News Reader Hub'}
        description={
          bn
            ? 'news.bsdc.info.bd এর জন্য নিরাপদ ও অরিজিন-আইসোলেটেড বাংলা ও ইংরেজি প্রযুক্তি সংবাদ কেন্দ্র।'
            : 'Origin-isolated reading hub for official technology journalism on news.bsdc.info.bd.'
        }
        path={ROUTES.news}
      />

      <div className="fab-container max-w-3xl space-y-5 py-6 sm:py-10">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <SectionHeading
            title={bn ? 'BSDC নিউজ রিডার হাব' : 'BSDC News Reader Hub'}
            description={
              bn
                ? 'news.bsdc.info.bd — আরামদায়ক পাঠ নিয়ন্ত্রণ ও সম্পূর্ণ অরিজিন আইসোলেশনসহ।'
                : 'news.bsdc.info.bd — reading comfort controls with strict origin isolation.'
            }
          />
          <ShareLinkButton
            title={bn ? 'BSDC নিউজ হাব' : 'BSDC News Hub'}
            url={`${SITE.url}${ROUTES.news}`}
            size="sm"
          />
        </div>

        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldCheck size={16} className="text-primary" aria-hidden="true" />
              <span className="text-xs font-semibold text-text">
                {bn ? 'নিরাপদ অরিজিন: news.bsdc.info.bd' : 'Verified origin: news.bsdc.info.bd'}
              </span>
              <Badge tone="green">{bn ? 'টোকেন-মুক্ত' : 'Isolated'}</Badge>
            </div>
            <a
              href={NEWS_ORIGIN}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-primary bg-primary px-3.5 py-1.5 text-xs font-semibold text-on-primary transition hover:opacity-90"
            >
              <Newspaper size={14} aria-hidden="true" />
              {bn ? 'news.bsdc.info.bd খুলুন' : 'Open news.bsdc.info.bd'}
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-2 px-3 py-2">
            <div className="flex items-center gap-2">
              <BookOpen size={15} className="text-muted" aria-hidden="true" />
              <span className="text-xs font-medium text-text">
                {bn ? `ফন্টের আকার: ${fontScale}%` : `Reader text size: ${fontScale}%`}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={bn ? 'ফন্ট ছোট করুন' : 'Decrease text size'}
                onClick={() => scaleStep(-10)}
                disabled={fontScale <= 85}
              >
                <Minus size={14} aria-hidden="true" />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={bn ? 'ফন্ট বড় করুন' : 'Increase text size'}
                onClick={() => scaleStep(10)}
                disabled={fontScale >= 130}
              >
                <Plus size={14} aria-hidden="true" />
              </Button>
              <Button
                type="button"
                size="sm"
                variant={relaxedLeading ? 'secondary' : 'outline'}
                onClick={() => setRelaxedLeading((prev) => !prev)}
              >
                {bn ? 'স্বাচ্ছন্দ্য ব্যবধান' : 'Relaxed spacing'}
              </Button>
            </div>
          </div>
        </Card>

        <ul
          className="grid gap-3 sm:grid-cols-2"
          style={{ fontSize: `${fontScale}%`, lineHeight: relaxedLeading ? 1.65 : 1.35 }}
        >
          {NEWS_DESKS.map((desk) => {
            const targetUrl = `${NEWS_ORIGIN}${desk.path}`;
            return (
              <li key={desk.slug}>
                <Card className="flex h-full flex-col justify-between gap-3">
                  <div className="space-y-1">
                    <h2 className="text-base font-bold text-text">
                      {bn ? desk.titleBn : desk.titleEn}
                    </h2>
                    <p className="text-sm text-muted">
                      {bn ? desk.summaryBn : desk.summaryEn}
                    </p>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <a
                      href={targetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                    >
                      {bn ? 'পড়ুন' : 'Read desk'}
                      <ArrowUpRight size={13} aria-hidden="true" />
                    </a>
                    <ShareLinkButton
                      title={bn ? desk.titleBn : desk.titleEn}
                      url={targetUrl}
                      size="sm"
                    />
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>

        <AdSlot
          placement="article"
          topics={['news', 'tech', 'bangladesh']}
          slotIndex={0}
          slotContext="news_hub"
          variant="editorial"
        />

        <p className="text-xs text-muted">
          {bn
            ? 'গোপনীয়তা নোট: আপনার BSDC সেশন টোকেন কখনোই news.bsdc.info.bd-এ পাঠানো হয় না; প্রতিটি লিংক আলাদা নিরাপদ ট্যাবে খোলে।'
            : 'Privacy note: your BSDC session token is never shared with news.bsdc.info.bd. Every article link opens in an isolated tab with noopener/noreferrer.'}
        </p>
      </div>
    </>
  );
}
