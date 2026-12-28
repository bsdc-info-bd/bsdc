import {
  BadgeCheck,
  Briefcase,
  Globe2,
  Megaphone,
  MessagesSquare,
  ShoppingBag,
  Sparkles,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Seo } from '@/components/seo/Seo';
import { AdSlot } from '@/components/ads/AdSlot';
import {
  AmbientAurora3D,
  Card,
  Countdown,
  ExternalLink,
  LinkButton,
  SectionHeading,
  SpatialCard3D,
} from '@/design-system';
import { FeedRail, TrendingTags } from '@/components/feed/FeedRail';
import { RightRail } from '@/components/billboards/RightRail';
import { TagSearch } from '@/components/feed/TagSearch';
import { ProfileCompletenessCard } from '@/components/suggestions/SmartSuggestionsCard';
import { ActivityPersonalizationCard } from '@/components/personalization/ActivityPersonalizationCard';
import { useActivityPersonalization } from '@/hooks/use-activity-personalization';
import type { ActivityLayout } from '@/lib/personalization/activity';
import { cn } from '@/lib/cn';
import { useProfileStore } from '@/store/profile-store';
import { FeedTabs } from '@/components/feed/FeedTabs';
import { ComposeBox } from '@/components/content/ComposeBox';
import { FollowSuggestions } from '@/components/social/FollowSuggestions';
import { launchConfig } from '@/lib/launch';
import { ECOSYSTEM_LINKS, PILLARS, ROUTES, SITE, type Pillar } from '@/lib/site';
import { selectIsSignedIn, useAuthStore } from '@/store/auth-store';

const PILLAR_ICONS: Record<Pillar, ReactNode> = {
  community: <MessagesSquare size={22} />,
  knowledge: <Sparkles size={22} />,
  opportunity: <Briefcase size={22} />,
  commerce: <ShoppingBag size={22} />,
  advertising: <Megaphone size={22} />,
  trust: <BadgeCheck size={22} />,
  reach: <Globe2 size={22} />,
};

export default function HomePage() {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'bn' ? 'bn' : 'en';
  const isSignedIn = useAuthStore(selectIsSignedIn);
  const myProfile = useProfileStore((state) => state.profile);
  const { personalization, isLoading, isError, refetch } = useActivityPersonalization();

  if (isSignedIn) {
    return (
      <>
        <Seo title={t('feed.heading')} description={t('feed.description')} path="/" noindex />
        <FeedLayout
          rail={
            <>
              <FeedRail />
              {myProfile ? (
                <div className="mt-6">
                  <ProfileCompletenessCard
                    profile={{
                      displayName: myProfile.displayName,
                      bio: myProfile.bio,
                      avatarUrl: myProfile.avatarUrl,
                      skills: myProfile.skills,
                      location: myProfile.location,
                      emailVerified: isSignedIn,
                    }}
                  />
                </div>
              ) : null}
              <TagSearch className="mt-6" />
              <TrendingTags className="mt-6" />
              <AdSlot
                placement="sidebar"
                city={myProfile?.location || undefined}
                slotIndex={0}
                slotContext="home_sidebar_auth"
                className="mt-6"
              />
              {/* A member who follows nobody has no ranking signals, so the feed
                  is thin until they do. This is how they start, and on a wide
                  screen it belongs beside the feed rather than pushing it down. */}
              <FollowSuggestions className="mt-6" />
            </>
          }
          personalization={personalization.layout}
        >
          <ActivityPersonalizationCard
            personalization={personalization}
            isLoading={isLoading}
            isError={isError}
            onRetry={refetch}
          />
          <SectionHeading title={t('feed.heading')} description={t('feed.description')} />
          <div className="mt-4">
            <ComposeBox />
          </div>
          <div className="mt-4">
            <FeedTabs maxAds={2} />
          </div>
        </FeedLayout>
      </>
    );
  }

  return (
    <>
      <Seo
        title={t('home.metaTitle')}
        description={t('home.metaDescription')}
        path="/"
        jsonLd={[
          {
            '@type': 'WebApplication',
            name: SITE.name,
            applicationCategory: 'SocialNetworkingApplication',
            operatingSystem: 'Web, Android',
            url: SITE.url,
            inLanguage: ['bn-BD', 'en-US'],
            offers: { '@type': 'Offer', price: '0', priceCurrency: 'BDT' },
          },
        ]}
      />

      <section className="fab-container py-6 sm:py-10">
        <AmbientAurora3D
          showShield
          shieldSize={210}
          className="rounded-3xl border border-border bg-surface p-6 shadow-sm sm:p-8"
        >
          <div className="max-w-[60ch] sm:pe-44">
            <p className="text-xs font-semibold uppercase tracking-wide text-green-700">
              {t('home.eyebrow')}
            </p>
            <h1 className="mt-2 text-4xl">{t('home.heading')}</h1>
            <p className="mt-3 text-base text-muted">{t('home.subheading')}</p>
            <div className="mt-5 flex flex-wrap gap-2">
              <LinkButton to={ROUTES.about}>{t('home.ctaAbout')}</LinkButton>
              <LinkButton to={ROUTES.guidelines} variant="outline">
                {t('nav.guidelines')}
              </LinkButton>
            </div>
          </div>
        </AmbientAurora3D>
      </section>

      <FeedLayout
        id="public-feed"
        rail={
          <>
            <FeedRail />
            <TagSearch className="mt-6" />
            <TrendingTags className="mt-6" />
            <AdSlot
              placement="sidebar"
              slotIndex={0}
              slotContext="home_sidebar_guest"
              className="mt-6"
            />
            <Card className="mt-6">
              <h2 className="text-base font-semibold">{t('home.feedJoin')}</h2>
              <p className="mt-1 text-sm text-muted">{t('home.feedBody')}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <LinkButton to={ROUTES.signup} size="sm">
                  {t('auth.signup.title')}
                </LinkButton>
                <LinkButton to={ROUTES.login} size="sm" variant="outline">
                  {t('auth.login.title')}
                </LinkButton>
              </div>
            </Card>
          </>
        }
      >
        <SectionHeading
          headingId="public-feed-heading"
          title={t('home.feedTitle')}
          description={t('home.feedBody')}
        />
        <div className="mt-4">
          <FeedTabs signedIn={false} maxAds={2} />
        </div>
      </FeedLayout>

      {launchConfig.launched ? null : (
        <section className="fab-container pb-8" aria-labelledby="launch-countdown">
          <Card>
            <h2 id="launch-countdown" className="text-xl">
              {t('home.countdownTitle')}
            </h2>
            <Countdown target={launchConfig.launchDate} className="mt-3" />
            <p className="mt-3 text-sm text-muted">{t('home.countdownNote')}</p>
          </Card>
        </section>
      )}

      <section className="fab-container pb-8" aria-labelledby="pillars">
        <SectionHeading headingId="pillars" title={t('home.pillarsTitle')} />
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {PILLARS.map((pillar) => (
            <li key={pillar} className="flex">
              <SpatialCard3D className="flex-1">
                <div className="flex items-center gap-2 text-green-700">
                  <span aria-hidden="true">{PILLAR_ICONS[pillar]}</span>
                  <h3 className="text-lg">{t(`home.pillars.${pillar}.title`)}</h3>
                </div>
                <p className="mt-2 text-sm text-muted">{t(`home.pillars.${pillar}.body`)}</p>
              </SpatialCard3D>
            </li>
          ))}
        </ul>
      </section>

      <section className="fab-container pb-10" aria-labelledby="ecosystem">
        <SectionHeading
          headingId="ecosystem"
          title={t('home.ecosystemTitle')}
          description={t('home.ecosystemBody')}
        />
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {ECOSYSTEM_LINKS.map((link) => (
            <Card as="li" key={link.href} padded={false} className="p-3">
              <ExternalLink href={link.href}>{t(link.labelKey)}</ExternalLink>
              <p className="mt-1 text-xs text-muted" lang={language}>
                {link.href.replace('https://', '')}
              </p>
            </Card>
          ))}
        </ul>
      </section>
    </>
  );
}

/**
 * The three-column reading layout, from dev.to.
 *
 * A rail, a column of posts, and — on a very wide screen — nothing else, because a
 * second sidebar is the difference between a reading page and a dashboard. Below
 * `lg` the rail moves above the feed as a short horizontal strip: hiding it behind
 * a drawer on a phone means half the audience never finds the marketplace, and a
 * drawer that has to be discovered is a drawer that is not used.
 */
const PERSONALIZATION_GRID: Record<ActivityLayout, string> = {
  focused:
    'md:grid-cols-[minmax(0,1fr)_320px] lg:grid-cols-[13rem_minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,13rem)_minmax(0,700px)_320px]',
  balanced:
    'md:grid-cols-[minmax(0,1fr)_320px] lg:grid-cols-[13rem_minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,13rem)_minmax(0,700px)_320px]',
  explorer:
    'md:grid-cols-[minmax(0,1fr)_320px] lg:grid-cols-[13rem_minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,13rem)_minmax(0,700px)_320px]',
};

function FeedLayout({
  rail,
  id,
  children,
  personalization = 'balanced',
}: {
  rail: ReactNode;
  id?: string;
  children: ReactNode;
  personalization?: ActivityLayout;
}) {
  return (
    <section
      id={id}
      className="fab-container pb-10 pt-4 sm:pt-6"
      data-personalization-layout={personalization}
    >
      <div
        className={cn(
          'grid grid-cols-1 gap-6 xl:justify-center 2xl:gap-10',
          PERSONALIZATION_GRID[personalization],
        )}
      >
        {/* On a phone the feed comes first and the rail — sections, trending
            tags, the sidebar's ad — follows it. A reader who opens the home
            page is there for the feed; putting a column of links above it on a
            412 px screen pushed the first post most of a screen down. It also
            lets the browser skip the rail's layout until it arrives
            (`defer-offscreen`), because it is now below the fold. */}
        <aside
          aria-label="Sections and tags"
          className="defer-offscreen hidden lg:order-none lg:sticky lg:top-20 lg:block lg:max-h-[calc(100dvh-5rem)] lg:self-start lg:overflow-y-auto lg:pr-1 [scrollbar-width:thin] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border"
        >
          {rail}
        </aside>
        <div className="order-1 mx-auto w-full min-w-0 max-w-[700px] md:order-none">{children}</div>
        <RightRail />
      </div>
    </section>
  );
}
