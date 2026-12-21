import { Github, Mail, Share2, ShieldAlert, User } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Seo } from '@/components/seo/Seo';
import { AmbientAurora3D, Card, ExternalLink, Prose } from '@/design-system';
import { ROUTES, SITE, SOCIAL_LINKS, SOCIAL_URLS } from '@/lib/site';

export default function ContactPage() {
  const { t } = useTranslation();

  return (
    <>
      <Seo
        title={t('contact.metaTitle')}
        description={t('contact.metaDescription')}
        path={ROUTES.contact}
        jsonLd={[
          {
            '@type': 'ContactPage',
            name: t('contact.heading'),
            url: `${SITE.url}${ROUTES.contact}`,
            mainEntity: {
              '@type': 'Organization',
              name: SITE.name,
              email: SITE.emails.primary,
              sameAs: SOCIAL_URLS,
              contactPoint: [
                {
                  '@type': 'ContactPoint',
                  contactType: 'customer support',
                  email: SITE.emails.primary,
                  availableLanguage: ['bn', 'en'],
                },
                {
                  '@type': 'ContactPoint',
                  contactType: 'sales',
                  email: SITE.emails.secondary,
                  availableLanguage: ['bn', 'en'],
                },
              ],
            },
          },
        ]}
      />

      <div className="fab-container py-6 sm:py-10">
        <AmbientAurora3D className="rounded-3xl border border-border bg-surface p-6 sm:p-8">
          <h1 className="text-3xl">{t('contact.heading')}</h1>
        </AmbientAurora3D>
        <Prose className="mt-6">
          <p>{t('contact.intro')}</p>
        </Prose>

        <ul className="mt-6 grid gap-3 sm:grid-cols-2">
          <Card as="li">
            <h2 className="flex items-center gap-2 text-lg">
              <Mail size={18} aria-hidden="true" className="text-green-700" />
              {t('contact.generalTitle')}
            </h2>
            <p className="mt-2 text-sm">
              <a
                className="text-blue-text underline underline-offset-2"
                href={`mailto:${SITE.emails.primary}`}
              >
                {SITE.emails.primary}
              </a>
            </p>
          </Card>

          <Card as="li">
            <h2 className="flex items-center gap-2 text-lg">
              <Mail size={18} aria-hidden="true" className="text-green-700" />
              {t('contact.partnershipTitle')}
            </h2>
            <p className="mt-2 text-sm">
              <a
                className="text-blue-text underline underline-offset-2"
                href={`mailto:${SITE.emails.secondary}`}
              >
                {SITE.emails.secondary}
              </a>
            </p>
          </Card>

          <Card as="li">
            <h2 className="flex items-center gap-2 text-lg">
              <ShieldAlert size={18} aria-hidden="true" className="text-green-700" />
              {t('contact.securityTitle')}
            </h2>
            <p className="mt-2 text-sm text-muted">{t('contact.securityBody')}</p>
          </Card>

          <Card as="li">
            <h2 className="flex items-center gap-2 text-lg">
              <Github size={18} aria-hidden="true" className="text-green-700" />
              {t('contact.repositoryTitle')}
            </h2>
            <p className="mt-2 text-sm">
              <ExternalLink href={SITE.repository}>bsdc-info-bd/bsdc</ExternalLink>
            </p>
          </Card>

          <Card as="li" className="sm:col-span-2">
            <h2 className="flex items-center gap-2 text-lg">
              <Share2 size={18} aria-hidden="true" className="text-green-700" />
              {t('common.socialAccounts')}
            </h2>
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
              {SOCIAL_LINKS.map((link) => (
                <li key={link.url}>
                  <ExternalLink href={link.url} className="text-sm" showIcon={false}>
                    {link.name}
                  </ExternalLink>
                </li>
              ))}
            </ul>
          </Card>

          <Card as="li" className="sm:col-span-2">
            <h2 className="flex items-center gap-2 text-lg">
              <User size={18} aria-hidden="true" className="text-green-700" />
              {t('contact.ownerTitle')}
            </h2>
            <p className="mt-2 text-sm">
              {SITE.owner.name} — {SITE.parentOrganization}
            </p>
            <p className="mt-1 text-sm">
              <ExternalLink href={SITE.owner.site}>
                {SITE.owner.site.replace('https://', '')}
              </ExternalLink>
            </p>
          </Card>
        </ul>
      </div>
    </>
  );
}
