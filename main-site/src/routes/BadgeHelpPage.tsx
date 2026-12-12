import { Info, LifeBuoy, MessageCircle, ShieldCheck } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Seo } from '@/components/seo/Seo';
import { BadgeSubNav } from '@/components/badge/BadgeSubNav';
import {
  AccordionItem,
  Alert,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  LinkButton,
  SectionHeading,
} from '@/design-system';
import { buildFaqPageJsonLd } from '@/lib/seo/engine';
import { ROUTES } from '@/lib/site';

/**
 * The eight questions, as key pairs rather than as inline copy.
 *
 * Both the visible accordion and the FAQPage structured data are built from this
 * one list, so the answer a search engine is given cannot drift from the answer
 * a member reads — which is the failure mode of hand-written JSON-LD, and the
 * one search engines penalise hardest.
 */
const QUESTIONS: readonly { title: string; body: string }[] = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
  title: `badge.help.q${n}Title`,
  body: `badge.help.q${n}Body`,
}));

/**
 * Questions and answers about the paid badge (`/verified/help`).
 *
 * Deliberately public and indexed: the price, the review delay and what happens
 * to an NID number are the three things a member needs before they will pay, and
 * hiding them behind sign-in would mean the honest answers are the hardest ones
 * to find. The answers include the ones that are not flattering — that nothing
 * renews automatically, that a person has to look at the payment, and that
 * photographs go to ImgBB like every other picture on the platform.
 */
export default function BadgeHelpPage() {
  const { t } = useTranslation();

  const faqEntries = useMemo(
    () => QUESTIONS.map((question) => ({ question: t(question.title), answer: t(question.body) })),
    [t],
  );

  const seoJsonLd = useMemo(() => [buildFaqPageJsonLd(faqEntries, ROUTES.badgeHelp)], [faqEntries]);

  return (
    <>
      <Seo
        title={t('badge.help.seoTitle')}
        description={t('badge.help.seoDescription')}
        path={ROUTES.badgeHelp}
        keywords={['verified badge', 'badge price', 'bKash', 'NID', 'BSDC verification']}
        breadcrumbs={[
          { name: t('nav.home'), path: ROUTES.home },
          { name: t('badge.nav.plans'), path: ROUTES.badge },
          { name: t('badge.nav.help'), path: ROUTES.badgeHelp },
        ]}
        jsonLd={seoJsonLd}
      />

      <div className="fab-container max-w-3xl space-y-6 py-6 sm:py-10">
        <BadgeSubNav active="help" />

        <SectionHeading title={t('badge.help.title')} description={t('badge.help.intro')} />

        <div className="divide-y divide-border rounded-card border border-border bg-surface">
          {QUESTIONS.map((question, index) => (
            <AccordionItem
              key={question.title}
              title={t(question.title)}
              className="px-4"
              // The price is open on arrival: it is the first thing anybody
              // checking this page is looking for.
              {...(index === 0 ? { defaultOpen: true } : {})}
            >
              <p className="pb-4 text-sm text-muted">{t(question.body)}</p>
            </AccordionItem>
          ))}
        </div>

        <Card padded>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck size={16} className="text-green-700" aria-hidden="true" />
              {t('badge.help.privacyTitle')}
            </CardTitle>
          </CardHeader>
          <CardBody className="space-y-3">
            <p className="text-sm text-muted">{t('badge.help.privacyBody')}</p>
            {/* The one caveat the answer above cannot carry: the NID number is
                closed to every direct read, but a photograph uploaded to ImgBB is
                reachable by anybody holding its URL. Saying so here is what makes
                the rest of the answer trustworthy. */}
            <Alert tone="warning" title={t('badge.apply.documentsTitle')}>
              {t('badge.apply.documentsNote')}
            </Alert>
          </CardBody>
        </Card>

        <Card padded>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <LifeBuoy size={16} className="text-green-700" aria-hidden="true" />
              {t('badge.help.contactTitle')}
            </CardTitle>
          </CardHeader>
          <CardBody className="space-y-3">
            <p className="flex items-start gap-2 text-sm text-muted">
              <Info size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
              {t('badge.help.contactBody')}
            </p>
            <LinkButton
              to={ROUTES.contact}
              variant="secondary"
              iconStart={<MessageCircle size={15} aria-hidden="true" />}
            >
              {t('badge.help.contactCta')}
            </LinkButton>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
