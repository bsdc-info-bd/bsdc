import { useTranslation } from 'react-i18next';
import { Seo } from '@/components/seo/Seo';
import {
  AmbientAurora3D,
  ExternalLink,
  HolographicBadge3D,
  LinkButton,
  Prose,
  SectionHeading,
  SpatialCard3D,
} from '@/design-system';
import { ROUTES, SITE, SOCIAL_LINKS, SOCIAL_URLS } from '@/lib/site';

const PRINCIPLE_KEYS = ['free', 'bilingual', 'accessible', 'honest'] as const;

export default function AboutPage() {
  const { t } = useTranslation();

  return (
    <>
      <Seo
        title={t('about.metaTitle')}
        description={t('about.metaDescription')}
        path={ROUTES.about}
        jsonLd={[
          {
            '@type': 'AboutPage',
            '@id': `${SITE.url}${ROUTES.about}#aboutpage`,
            name: t('about.heading'),
            description: t('about.metaDescription'),
            url: `${SITE.url}${ROUTES.about}`,
            mainEntity: { '@id': `${SITE.url}/#organization` },
            sameAs: SOCIAL_URLS,
          },
          {
            '@type': 'Person',
            name: SITE.owner.name,
            jobTitle: 'Founder and Chief Executive Officer',
            worksFor: { '@type': 'Organization', name: SITE.parentOrganization },
            url: SITE.owner.site,
          },
        ]}
      />

      <article className="fab-container py-6 sm:py-10">
        <AmbientAurora3D
          showShield
          shieldSize={180}
          className="rounded-3xl border border-border bg-surface p-6 sm:p-8"
        >
          <HolographicBadge3D label={SITE.shortName} subtitle={SITE.parentOrganization} size="sm" />
          <h1 className="mt-3 text-3xl sm:pe-40">{t('about.heading')}</h1>
        </AmbientAurora3D>

        <section className="mt-6">
          <SectionHeading title={t('about.entityTitle')} level={2} />
          <Prose>
            <p>{t('about.entityBody')}</p>
          </Prose>
        </section>

        <section className="mt-6">
          <SectionHeading title={t('about.missionTitle')} level={2} />
          <Prose>
            <p>{t('about.missionBody')}</p>
          </Prose>
        </section>

        <section className="mt-8">
          <SectionHeading title={t('about.principlesTitle')} level={2} />
          <ul className="grid gap-3 sm:grid-cols-2">
            {PRINCIPLE_KEYS.map((key) => (
              <li key={key} className="flex">
                <SpatialCard3D className="flex-1">
                  <p className="text-sm">{t(`about.principles.${key}`)}</p>
                </SpatialCard3D>
              </li>
            ))}
          </ul>
        </section>

        <section className="mt-8">
          <SectionHeading title={t('about.ownerTitle')} level={2} />
          <Prose>
            <p>{t('about.ownerBody')}</p>
            <p>
              <strong>{SITE.owner.name}</strong> — {t('contact.ownerTitle')},{' '}
              {SITE.parentOrganization}
            </p>
          </Prose>
          <LinkButton to={ROUTES.contact} className="mt-4" variant="outline">
            {t('about.contactCta')}
          </LinkButton>
        </section>

        <section className="mt-8">
          <SectionHeading title={t('common.socialAccounts')} level={2} />
          <Prose>
            <p>{t('about.socialBody')}</p>
          </Prose>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {SOCIAL_LINKS.map((link) => (
              <li key={link.url}>
                <SpatialCard3D className="flex h-full items-center justify-between gap-2">
                  <span className="text-sm font-semibold">{link.name}</span>
                  <ExternalLink href={link.url} className="text-sm" showIcon={false}>
                    {link.url.replace('https://', '').replace(/\/$/, '')}
                  </ExternalLink>
                </SpatialCard3D>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm text-muted">
            {SITE.emails.primary} · {SITE.emails.secondary}
          </p>
        </section>
      </article>
    </>
  );
}
