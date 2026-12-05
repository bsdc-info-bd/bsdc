/**
 * The four pages a link in the footer promised.
 *
 * The home page has linked to `/help/`, `/terms/` and `/privacy/` since Response 6 and
 * the build has never written one of them, so every link in the footer of the marketing
 * site was a 404. That is the kind of defect a build cannot see: the HTML is valid, the
 * reference is relative, and nothing checks that the file exists — which is exactly what
 * `scripts/audit-bundle.mjs` now does.
 *
 * The copy is written from what the platform actually does, not from a template: the
 * fee numbers come from the same constants the pricing engine reads, the delivery rule
 * is `undal_geofence_zones`, and the money paragraph is the ledger. A terms page that
 * describes a different product is worse than no terms page, because it is the one a
 * dispute is argued against.
 */
import {
  COMMISSION_RATE,
  POISHA_PER_BDT,
  PUBLIC_ORIGIN,
  SMALL_ORDER_FEE_POISHA,
  SMALL_ORDER_RIDER_SHARE_POISHA,
} from '@undal/shared-config';
import { t, type Locale } from '@undal/shared-ui';

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** The three numbers the legal pages quote, derived once. */
const NUMBERS = {
  fee: SMALL_ORDER_FEE_POISHA / POISHA_PER_BDT,
  riderShare: SMALL_ORDER_RIDER_SHARE_POISHA / POISHA_PER_BDT,
  commission: Math.round(COMMISSION_RATE * 100),
} as const;

export interface LegalSection {
  readonly heading: string;
  readonly paragraphs: readonly string[];
  /** Rendered as a list, because a policy read as prose is a policy nobody checks. */
  readonly points?: readonly string[];
}

export interface LegalDocument {
  readonly slug: 'help' | 'terms' | 'privacy' | 'licence';
  readonly title: string;
  readonly lede: string;
  readonly sections: readonly LegalSection[];
}

/**
 * The four documents, in both languages.
 *
 * Bengali first, because it is the default at the origin and the customer reading a
 * refund policy is more likely to be doing it on a phone in Sylhet than in a browser in
 * English. The English text is a translation of the same facts, not a longer document
 * with extra promises.
 */
export function legalDocuments(locale: Locale): readonly LegalDocument[] {
  const bn = locale === 'bn';
  const fee = `৳${NUMBERS.fee}`;
  const share = `৳${NUMBERS.riderShare}`;

  return [
    {
      slug: 'help',
      title: bn ? 'সহায়তা' : 'Help',
      lede: bn
        ? 'প্রশ্ন, অভিযোগ আর অর্ডারের সমস্যা — সব এক জায়গায়।'
        : 'Questions, complaints and order problems, in one place.',
      sections: [
        {
          heading: bn ? 'অর্ডার নিয়ে সমস্যা' : 'A problem with an order',
          paragraphs: [
            bn
              ? 'অর্ডার স্ক্রিনে ওই অর্ডারটি খুলুন এবং “সমস্যা জানান” চাপুন। অভিযোগটি অর্ডারের সাথে সংযুক্ত হয়ে যায়, তাই আপনাকে অর্ডার নম্বর মুখস্থ করতে হয় না।'
              : 'Open the order on the orders screen and tap “report a problem”. The report is attached to the order, so you never have to memorise an order number.',
          ],
          points: [
            bn ? 'ওয়েটিং টাইম শেষ হলে টাকা ফেরতের অনুরোধ স্বয়ংক্রিয়ভাবে রেকর্ড হয়।' : 'When a waiting time runs out, the refund request is recorded automatically.',
            bn ? 'প্রতিটি সিদ্ধান্তের একটি অডিট এন্ট্রি থাকে, যা কেউ মুছে ফেলতে পারে না।' : 'Every decision leaves an audit entry that nobody can delete.',
            bn ? 'অভিযোগের অবস্থা অর্ডার স্ক্রিনেই দেখা যায়।' : 'The state of a complaint is visible on the order screen.',
          ],
        },
        {
          heading: bn ? 'টাকা ফেরত' : 'Refunds',
          paragraphs: [
            bn
              ? 'কার্ড বা মোবাইল ব্যাংকিং দিয়ে দেওয়া টাকা সেই মাধ্যমেই ফেরত যায়। ক্যাশ অন ডেলিভারির ক্ষেত্রে ফেরতটি পরের অর্ডারের সাথে সমন্বয় হয় বা রাইডার প্রমাণসহ নগদ ফেরত দেয়।'
              : 'Money paid by card or mobile banking returns the same way. For cash on delivery, the refund is netted against a later order or handed back in cash against a rider’s proof.',
            bn
              ? 'আমাদের হিসাব একটি লেজারে লেখা হয় যেখানে যোগ করা যায়, বদলানো যায় না।'
              : 'Our books are a ledger that can be appended to and never edited.',
          ],
        },
        {
          heading: bn ? 'আমাদের সাথে যোগাযোগ' : 'Reaching us',
          paragraphs: [
            bn
              ? 'সাপোর্টের জন্য অ্যাপের ভেতরের ফর্মটিই দ্রুততম পথ, কারণ সেটি অর্ডার, রাইডার আর পেমেন্ট একসাথে দেখতে পায়।'
              : 'The in-app form is the fastest route, because it can see the order, the rider and the payment together.',
          ],
        },
      ],
    },
    {
      slug: 'terms',
      title: bn ? 'শর্তাবলী' : 'Terms',
      lede: bn
        ? 'সংক্ষেপে: আমরা খাবার পৌঁছে দিই, দাম আগেই দেখা যায়, আর টাকা কোথায় যায় তা লেখা থাকে।'
        : 'In short: we deliver food, the price is visible before you pay, and where the money goes is written down.',
      sections: [
        {
          heading: bn ? 'দাম' : 'Prices',
          paragraphs: [
            bn
              ? `মেনু, ডেলিভারি আর ছোট অর্ডারের ফি — সবই চেকআউটের আগে দেখানো হয়। ছোট অর্ডারের ফি ${fee}, যার ${share} রাইডারের।`
              : `Menu, delivery and the small-order fee are all shown before you pay. The small-order fee is ${fee}, of which the rider receives ${share}.`,
            bn
              ? 'দোকান তার নিজের দাম ঠিক করে; আমরা কমিশন নিই, দামের উপর আলাদা কিছু যোগ করি না।'
              : 'A store sets its own prices; we take a commission rather than adding a markup.',
          ],
        },
        {
          heading: bn ? 'ডেলিভারি এলাকা' : 'Where we deliver',
          paragraphs: [
            bn
              ? 'প্রতিটি ডেলিভারি এলাকা একটি নির্দিষ্ট সীমানার ভেতরে। ঠিকানাটি সীমানার বাইরে হলে চেকআউট টাকা নেওয়ার আগেই তা বলে দেয়।'
              : 'Every delivery area is a defined boundary. If an address falls outside it, checkout says so before any money is taken.',
          ],
        },
        {
          heading: bn ? 'বাতিল' : 'Cancellation',
          paragraphs: [
            bn
              ? 'দোকান রান্না শুরু করার আগে পর্যন্ত বাতিল করা যায়। রান্না শুরু হলে বাতিলের জন্য অনুমোদন লাগে, কারণ খাবারটি ইতিমধ্যেই তৈরি হচ্ছে।'
              : 'An order can be cancelled until the store starts cooking. After that, a cancellation needs approval, because the food is already being made.',
          ],
        },
        {
          heading: bn ? 'দায়' : 'Liability',
          paragraphs: [
            bn
              ? 'খাবারের নিরাপত্তা ও গুণমানের দায় দোকানের, এবং দোকানকে অনুমোদনের আগে কাগজপত্র যাচাই করা হয়। ডেলিভারির সময় পর্যন্ত বহনের দায় আমাদের।'
              : 'The store is responsible for the safety and quality of the food, and its papers are checked before approval. Carriage is our responsibility until delivery.',
          ],
        },
      ],
    },
    {
      slug: 'privacy',
      title: bn ? 'গোপনীয়তা' : 'Privacy',
      lede: bn
        ? 'আমরা যা রাখি, কেন রাখি, আর কতদিন রাখি।'
        : 'What we keep, why we keep it, and for how long.',
      sections: [
        {
          heading: bn ? 'আমরা যা সংগ্রহ করি' : 'What we collect',
          paragraphs: [
            bn
              ? 'নাম, ফোন নম্বর, ডেলিভারি ঠিকানা আর অর্ডারের ইতিহাস — সেবা দিতে যা দরকার। অবস্থান কেবল তখনই নেওয়া হয় যখন আপনি অ্যাপে সেটি অনুমোদন করেন, এবং শিফট শেষ হলে মুছে যায়।'
              : 'Name, phone number, delivery addresses and order history — what the service needs. Location is read only while you allow it in the app, and is cleared when a shift ends.',
          ],
        },
        {
          heading: bn ? 'কতদিন' : 'How long',
          paragraphs: [
            bn
              ? 'অর্ডার ও পেমেন্টের রেকর্ড হিসাবরক্ষণের জন্য রাখা হয়। রাইডারের অবস্থান কয়েক মিনিটের বেশি রাখা হয় না; পুরোনো অবস্থান নিয়মিত মুছে ফেলা হয়।'
              : 'Order and payment records are kept for accounting. A rider’s position is kept for minutes, not days; older positions are purged on a schedule.',
          ],
        },
        {
          heading: bn ? 'কারা দেখতে পারে' : 'Who can see it',
          paragraphs: [
            bn
              ? 'গ্রাহক নিজের ডেটা দেখেন, দোকান তার নিজের অর্ডার, রাইডার তার নিজের ডেলিভারি। এই সীমা ডেটাবেসেই প্রয়োগ করা হয়, অ্যাপের কোডে নয়।'
              : 'A customer sees their own data, a store its own orders, a rider their own deliveries. The boundary is enforced in the database, not in app code.',
          ],
        },
      ],
    },
    {
      slug: 'licence',
      title: bn ? 'লাইসেন্স' : 'Licence',
      lede: bn
        ? 'এই সাইটটি যেভাবে তৈরি, এবং কী দিয়ে।'
        : 'How this site is built, and with what.',
      sections: [
        {
          heading: bn ? 'নির্ভরতা' : 'Dependencies',
          paragraphs: [
            bn
              ? 'প্রতিটি নির্ভরতার লাইসেন্স স্বয়ংক্রিয়ভাবে যাচাই করা হয়। AGPL বা SSPL লাইসেন্সের কোনো প্যাকেজ এখানে নেই, কারণ এমন লাইসেন্স সেবা হিসেবে চালালে নিজের সোর্স প্রকাশ করতে হয়।'
              : 'Every dependency’s licence is checked automatically. No package here is AGPL or SSPL, because offering such software as a service obliges you to publish your own source.',
            bn
              ? 'লাইসেন্সহীন কোনো প্যাকেজও নেই: লাইসেন্স ছাড়া সফটওয়্যার হস্তান্তর করা যায় না।'
              : 'Nor is any package unlicensed: software without a licence cannot be handed over.',
          ],
        },
        {
          heading: bn ? 'এই সাইট' : 'This site',
          paragraphs: [
            bn
              ? 'সাইটটি পূর্বনির্মিত (prerendered) — কোনো ক্লায়েন্ট-সাইড ফ্রেমওয়ার্ক নেই, তাই ধীর সংযোগেও প্রথম স্ক্রিন দ্রুত আসে।'
              : 'The site is prerendered — there is no client-side framework, so the first screen arrives quickly even on a slow connection.',
          ],
        },
      ],
    },
  ];
}

/**
 * One document as a page.
 *
 * `noindex` on the last two: a licence page is a fact for a reviewer, not a search
 * result, and a policy page that outranks a store page is noise in a city where the
 * store is what somebody was looking for. Help and Terms are indexable — those are what
 * a customer searches for.
 */
export function legalPage(document: LegalDocument, locale: Locale): string {
  const other: Locale = locale === 'bn' ? 'en' : 'bn';
  const base = locale === 'en' ? '/en' : '';
  const indexable = document.slug === 'help' || document.slug === 'terms';
  const canonical = `${PUBLIC_ORIGIN}${base}/${document.slug}/`;

  const body = document.sections
    .map(
      (section) => `
    <section>
      <h2>${escapeHtml(section.heading)}</h2>
      ${section.paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join('\n      ')}
      ${
        section.points === undefined
          ? ''
          : `<ul>
        ${section.points.map((point) => `<li>${escapeHtml(point)}</li>`).join('\n        ')}
      </ul>`
      }
    </section>`,
    )
    .join('');

  return `<!doctype html>
<html lang="${locale}" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(document.title)} — ${escapeHtml(t(locale, 'app.name'))}</title>
<meta name="description" content="${escapeHtml(document.lede)}">
${indexable ? '' : '<meta name="robots" content="noindex">'}
<link rel="canonical" href="${canonical}">
<link rel="alternate" hreflang="bn" href="${PUBLIC_ORIGIN}/${document.slug}/">
<link rel="alternate" hreflang="en" href="${PUBLIC_ORIGIN}/en/${document.slug}/">
<link rel="alternate" hreflang="x-default" href="${PUBLIC_ORIGIN}/${document.slug}/">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/site.css">
<style>
  .doc { max-width: 46rem; margin: 0 auto; padding: var(--u-6) var(--u-4) var(--u-10); }
  .doc h1 { font-family: var(--u-font-display); }
  .doc h2 { margin-top: var(--u-6); font-size: 1.125rem; }
  .doc p, .doc li { color: var(--u-ink-soft); max-width: 40rem; }
  .doc ul { padding-inline-start: var(--u-5); }
  .doc__lede { color: var(--u-ink-soft); }
</style>
</head>
<body>
<header class="bar">
  <a class="bar__brand" href="/" aria-label="${escapeHtml(t(locale, 'app.name'))}">
    <img src="/brand/undal/customer.jpg" alt="" width="32" height="32" decoding="async">
    <span>${escapeHtml(t(locale, 'app.name'))}</span>
  </a>
  <nav aria-label="Main">
    <a href="${base}/">${escapeHtml(t(locale, 'nav.home'))}</a>
    <a href="${base}/help/">${escapeHtml(t(locale, 'nav.help'))}</a>
    <a href="${other === 'bn' ? '/' : '/en/'}${document.slug}/" hreflang="${other}" lang="${other}">${other === 'bn' ? 'বাংলা' : 'English'}</a>
  </nav>
  <a class="btn btn--ghost" href="https://app.undal.bsdc.info.bd/">${escapeHtml(t(locale, 'action.signIn'))}</a>
</header>

<main id="main" class="doc">
  <h1>${escapeHtml(document.title)}</h1>
  <p class="doc__lede">${escapeHtml(document.lede)}</p>${body}
</main>

<footer class="foot">
  <p>© ${new Date().getFullYear()} ${escapeHtml(t(locale, 'app.name'))} · BSDC</p>
  <nav aria-label="${escapeHtml(t(locale, 'a11y.legalNav'))}">
    <a href="${base}/terms/">${escapeHtml(t(locale, 'legal.terms'))}</a>
    <a href="${base}/privacy/">${escapeHtml(t(locale, 'legal.privacy'))}</a>
    <a href="${base}/help/">${escapeHtml(t(locale, 'nav.help'))}</a>
    <a href="${base}/licence/">${escapeHtml(t(locale, 'legal.licence'))}</a>
  </nav>
</footer>
</body>
</html>
`;
}
