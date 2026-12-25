/**
 * What each kind of notification says, in the language the device asked for.
 *
 * A push is read on a lock screen, at a glance, in one second, sometimes with a
 * phone held at an angle. "Someone reacted to your post" is a sentence that
 * tells a member nothing they can act on. These builders produce the two things
 * a notification needs — a title with a name in it and a body that says what
 * happened — from the row the database already wrote, so the words are chosen
 * per device rather than baked into a stored body.
 *
 * Bangla is the default. A device that subscribed with `language = 'en'` gets
 * English, and the choice is per device because one member reads one language on
 * a laptop and another on a phone.
 */

export type NotificationKind =
  | 'follow'
  | 'reaction'
  | 'comment'
  | 'reply'
  | 'mention'
  | 'bookmark'
  | 'share'
  | 'post_published'
  | 'moderation'
  | 'message'
  | 'order'
  | 'review'
  | 'payout'
  | 'course'
  | 'job'
  | 'event'
  | 'certificate'
  | 'mention_group'
  | 'group_invite'
  | 'feedback'
  | 'notice_reminder'
  // Messenger pipeline (msg-worker): calls, group chats, in-thread reactions
  // and read receipts never wait for a digest.
  | 'call'
  | 'call_missed'
  | 'group_message'
  | 'reaction_message'
  | 'read_receipt'
  // Digest windows: Morning Sunshine, Good Night and the assistant-style digests.
  | 'morning_sunshine'
  | 'good_night'
  | 'suggestion'
  | 'marketplace_digest'
  | 'ad_digest'
  | 'location_digest';

export interface PushWords {
  title: string;
  body: string;
  url: string;
  tag: string;
  /** A conversation, a post, a thread: what a later push may replace. */
  topic: string;
  /** Real domain notification kind preserved for native clients & analytics. */
  kind?: NotificationKind;
  /** Conversation ID when this notification belongs to a Messenger thread. */
  conversationId?: string;
  /** True when these words are a scheduled digest rather than one live event. */
  digest?: boolean;
}

export interface NotificationSource {
  id: string;
  kind: NotificationKind;
  /** The actor's display name, or '' when the row has no actor. */
  actorName: string;
  /** What the actor said, already trimmed by the caller. */
  preview: string;
  /** The path to open. Validated again here; a push never navigates a script. */
  url: string;
  language: 'bn' | 'en';
  /** Where the notification lives. Used to build a stable collapse key. */
  conversationId?: string;
  postId?: string;
}

/** The Bangla digits a member actually reads. */
const BANGLA_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

export function toBanglaDigits(value: number): string {
  return String(value)
    .split('')
    .map((digit) => {
      const index = Number.parseInt(digit, 10);
      return Number.isNaN(index) ? digit : (BANGLA_DIGITS[index] ?? digit);
    })
    .join('');
}

/**
 * A name, safe to render in a notification.
 *
 * Control characters and line breaks go: a display name ending in a newline is a
 * title that renders as an empty bar on some Android lock screens.
 */
export function cleanName(raw: string, fallback: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 60) : fallback;
}

/** A preview, cut on a word boundary so it does not end mid-syllable. */
/** Select one half of the database's `English | Bangla` reminder body. */
export function localizedNotificationPreview(raw: string, language: 'bn' | 'en'): string {
  const separator = raw.indexOf(' | ');
  if (separator <= 0) return raw;
  const english = raw.slice(0, separator).trim();
  const bangla = raw.slice(separator + 3).trim();
  if (!english || !bangla) return raw;
  return language === 'en' ? english : bangla;
}

export function cleanPreview(raw: string, max = 110): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= max) return cleaned;
  const cut = cleaned.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/**
 * A path this worker is willing to send a browser to.
 *
 * Absolute URLs are refused outright: a notification that opens another origin
 * is a phishing vector wearing this platform's icon. Only a path on this site is
 * ever accepted, and a path that tries to escape loses its dots.
 */
const INTERNAL_PATH_ORIGIN = 'https://internal.invalid';
// Control characters are deliberately rejected in untrusted link destinations.
// eslint-disable-next-line no-control-regex
const UNSAFE_PATH_CHARACTERS = /[\\\s\u0000-\u001f\u007f]/;

function fullyDecodedPath(path: string): string | null {
  let decoded = path;
  for (let round = 0; round < 4; round += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) return decoded;
      decoded = next;
    } catch {
      return null;
    }
  }
  return null;
}

export function safePath(raw: string, fallback = '/notifications'): string {
  const trimmed = raw.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > 300 ||
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    UNSAFE_PATH_CHARACTERS.test(trimmed)
  ) {
    return fallback;
  }
  const rawPath = trimmed.split(/[?#]/, 1)[0] ?? '';
  const decodedPath = fullyDecodedPath(rawPath);
  const rawSlashes = rawPath.split('/').length - 1;
  if (
    decodedPath === null ||
    decodedPath.split('/').length - 1 !== rawSlashes ||
    !decodedPath.startsWith('/') ||
    decodedPath.startsWith('//') ||
    decodedPath.includes('//') ||
    decodedPath.includes('..') ||
    decodedPath.includes('/./') ||
    decodedPath.endsWith('/.') ||
    decodedPath.includes('?') ||
    decodedPath.includes('#') ||
    UNSAFE_PATH_CHARACTERS.test(decodedPath)
  ) {
    return fallback;
  }
  try {
    const parsed = new URL(decodedPath, INTERNAL_PATH_ORIGIN);
    if (
      parsed.origin !== INTERNAL_PATH_ORIGIN ||
      parsed.search.length > 0 ||
      parsed.hash.length > 0 ||
      decodeURIComponent(parsed.pathname) !== decodedPath
    ) {
      return fallback;
    }
  } catch {
    return fallback;
  }
  return trimmed;
}

const NAMES: Record<NotificationKind, { bn: string; en: string }> = {
  follow: { bn: 'নতুন অনুসরণকারী', en: 'New follower' },
  reaction: { bn: 'নতুন প্রতিক্রিয়া', en: 'New reaction' },
  comment: { bn: 'নতুন মন্তব্য', en: 'New comment' },
  reply: { bn: 'নতুন উত্তর', en: 'New reply' },
  mention: { bn: 'আপনাকে উল্লেখ করা হয়েছে', en: 'You were mentioned' },
  bookmark: { bn: 'বুকমার্ক', en: 'Bookmark' },
  share: { bn: 'শেয়ার', en: 'Share' },
  post_published: { bn: 'নতুন পোস্ট', en: 'New post' },
  moderation: { bn: 'মডারেশন', en: 'Moderation' },
  message: { bn: 'নতুন বার্তা', en: 'New message' },
  order: { bn: 'নতুন অর্ডার', en: 'New order' },
  review: { bn: 'নতুন রিভিউ', en: 'New review' },
  payout: { bn: 'পেমেন্ট', en: 'Payout' },
  course: { bn: 'কোর্স', en: 'Course' },
  job: { bn: 'চাকরি', en: 'Job' },
  event: { bn: 'ইভেন্ট', en: 'Event' },
  certificate: { bn: 'সার্টিফিকেট', en: 'Certificate' },
  mention_group: { bn: 'গ্রুপে উল্লেখ', en: 'Group mention' },
  group_invite: { bn: 'গ্রুপ আমন্ত্রণ', en: 'Group invitation' },
  feedback: { bn: 'মতামত', en: 'Feedback' },
  notice_reminder: { bn: 'দৈনিক মনে করিয়ে দেওয়া', en: 'Daily reminder' },
  call: { bn: 'ইনকামিং কল', en: 'Incoming call' },
  call_missed: { bn: 'মিসড কল', en: 'Missed call' },
  group_message: { bn: 'গ্রুপ বার্তা', en: 'Group message' },
  reaction_message: { bn: 'বার্তায় প্রতিক্রিয়া', en: 'Message reaction' },
  read_receipt: { bn: 'বার্তা পঠিত', en: 'Message read' },
  morning_sunshine: { bn: 'শুভ সকাল', en: 'Morning Sunshine' },
  good_night: { bn: 'শুভ রাত্রি', en: 'Good Night' },
  suggestion: { bn: 'আপনার জন্য প্রস্তাব', en: 'Suggestion for you' },
  marketplace_digest: { bn: 'মার্কেটপ্লেস সারসংক্ষেপ', en: 'Marketplace digest' },
  ad_digest: { bn: 'স্পনসরড সারসংক্ষেপ', en: 'Sponsored digest' },
  location_digest: { bn: 'আশেপাশের সারসংক্ষেপ', en: 'Near you digest' },
};

/** The words for one notification, in one language. */
export function wordsFor(source: NotificationSource): PushWords {
  const name = cleanName(source.actorName, source.language === 'en' ? 'Someone' : 'কেউ একজন');
  const preview = cleanPreview(
    source.kind === 'notice_reminder'
      ? localizedNotificationPreview(source.preview, source.language)
      : source.preview,
  );
  const url = safePath(source.url);
  const meta = NAMES[source.kind] ?? NAMES.moderation;
  const label = meta[source.language];
  const en = source.language === 'en';

  /** A body made of the name, the verb and what was said. */
  const said = (verb: { bn: string; en: string }): string => {
    const lead = en ? `${name} ${verb.en}` : `${name} ${verb.bn}`;
    return preview.length > 0 ? `${lead}: ${preview}` : lead;
  };

  let body: string;
  switch (source.kind) {
    case 'message':
      body =
        preview.length > 0 ? preview : en ? 'Sent you a message' : 'আপনাকে একটি বার্তা পাঠিয়েছেন';
      break;
    case 'comment':
      body = said({ bn: 'মন্তব্য করেছেন', en: 'commented' });
      break;
    case 'reply':
      body = said({ bn: 'উত্তর দিয়েছেন', en: 'replied' });
      break;
    case 'reaction':
      body =
        preview.length > 0
          ? said({ bn: 'প্রতিক্রিয়া জানিয়েছেন', en: 'reacted' })
          : said({ bn: 'আপনার পোস্টে প্রতিক্রিয়া জানিয়েছেন', en: 'reacted to your post' });
      break;
    case 'mention':
      body = said({ bn: 'আপনাকে উল্লেখ করেছেন', en: 'mentioned you' });
      break;
    case 'mention_group':
      body = said({ bn: 'গ্রুপে আপনাকে উল্লেখ করেছেন', en: 'mentioned you in a group' });
      break;
    case 'follow':
      body = en ? `${name} started following you` : `${name} আপনাকে অনুসরণ শুরু করেছেন`;
      break;
    case 'share':
      body = en ? `${name} shared your post` : `${name} আপনার পোস্ট শেয়ার করেছেন`;
      break;
    case 'bookmark':
      body = en ? `${name} saved your post` : `${name} আপনার পোস্ট সংরক্ষণ করেছেন`;
      break;
    case 'post_published':
      body = said({ bn: 'নতুন কিছু প্রকাশ করেছেন', en: 'published something new' });
      break;
    case 'moderation':
      body =
        preview.length > 0
          ? preview
          : en
            ? 'A report needs your review'
            : 'একটি রিপোর্ট পর্যালোচনা প্রয়োজন';
      break;
    case 'order':
      body =
        preview.length > 0 ? preview : en ? 'You have a new order' : 'আপনার একটি নতুন অর্ডার আছে';
      break;
    case 'review':
      body = said({ bn: 'একটি রিভিউ দিয়েছেন', en: 'left a review' });
      break;
    case 'payout':
      body =
        preview.length > 0
          ? preview
          : en
            ? 'A payout was processed'
            : 'একটি পেমেন্ট প্রক্রিয়া করা হয়েছে';
      break;
    case 'course':
      body =
        preview.length > 0
          ? preview
          : en
            ? 'Your course has an update'
            : 'আপনার কোর্সে একটি নতুন আপডেট আছে';
      break;
    case 'job':
      body = said({ bn: 'একটি চাকরির সুযোগ দিয়েছেন', en: 'posted a job' });
      break;
    case 'event':
      body = said({ bn: 'একটি ইভেন্ট তৈরি করেছেন', en: 'created an event' });
      break;
    case 'certificate':
      body =
        preview.length > 0
          ? preview
          : en
            ? 'Your certificate is ready'
            : 'আপনার সার্টিফিকেট প্রস্তুত';
      break;
    case 'group_invite':
      body = said({ bn: 'আপনাকে একটি গ্রুপে আমন্ত্রণ জানিয়েছেন', en: 'invited you to a group' });
      break;
    case 'feedback':
      body =
        preview.length > 0
          ? preview
          : en
            ? 'New feedback or report update'
            : 'নতুন মতামত বা রিপোর্ট আপডেট';
      break;
    case 'call':
      body = en ? `${name} is calling you` : `${name} আপনাকে কল করছেন`;
      break;
    case 'call_missed':
      body = en ? `Missed call from ${name}` : `${name} থেকে মিসড কল`;
      break;
    case 'group_message':
      body =
        preview.length > 0
          ? preview
          : en
            ? 'New message in a group you follow'
            : 'আপনার গ্রুপে নতুন বার্তা';
      break;
    case 'reaction_message':
      body = said({ bn: 'আপনার বার্তায় প্রতিক্রিয়া জানিয়েছেন', en: 'reacted to your message' });
      break;
    case 'read_receipt':
      body =
        preview.length > 0
          ? preview
          : en
            ? `${name} read your message`
            : `${name} আপনার বার্তা পড়েছেন`;
      break;
    case 'morning_sunshine':
    case 'good_night':
    case 'suggestion':
    case 'marketplace_digest':
    case 'ad_digest':
    case 'location_digest':
      body = preview.length > 0 ? preview : label;
      break;
    default:
      body = preview.length > 0 ? preview : label;
      break;
  }

  // The collapse key: a conversation collapses to one row, so ten messages do
  // not become ten notification shades over the member's lock screen.
  const topicBase =
    source.conversationId !== undefined && source.conversationId.length > 0
      ? `c-${source.conversationId}`
      : source.postId !== undefined && source.postId.length > 0
        ? `p-${source.postId}`
        : `n-${source.id}`;

  return {
    title:
      source.kind === 'message' && cleanName(source.actorName, '').length > 0
        ? `${name} · BSDC`
        : `${label} · BSDC`,
    body: body.length > 0 ? body : label,
    url,
    tag: `bsdc-${source.kind}-${topicBase}`,
    topic: topicBase,
    kind: source.kind,
    ...(source.conversationId !== undefined && source.conversationId.length > 0
      ? { conversationId: source.conversationId }
      : {}),
  };
}

/**
 * Summarises several notifications that arrived while the device was quiet.
 *
 * A member who opens their phone after an hour does not want eleven banners on
 * their lock screen: they want one line telling them who was most active and
 * how many others are waiting inside.
 */
export function summarise(
  sources: readonly NotificationSource[],
  language: 'bn' | 'en',
): PushWords | null {
  if (sources.length === 0) return null;
  if (sources.length === 1 && sources[0] !== undefined) return wordsFor(sources[0]);

  const count = sources.length;
  const newest = sources[sources.length - 1];

  // If every queued row belongs to the same Messenger thread, keep the thread URL,
  // conversationId, kind, and topic intact so tapping or replying still opens that chat.
  const firstConversationId = sources[0]?.conversationId;
  const sameThread =
    typeof firstConversationId === 'string' &&
    firstConversationId.length > 0 &&
    sources.every((s) => s.conversationId === firstConversationId && s.kind === 'message');
  if (sameThread && newest !== undefined) {
    const sender = cleanName(newest.actorName, language === 'en' ? 'New messages' : 'নতুন বার্তা');
    const latestPreview = cleanPreview(newest.preview);
    const title =
      language === 'en'
        ? `${sender} (${count} messages) · BSDC`
        : `${sender} (${toBanglaDigits(count)}টি বার্তা) · BSDC`;
    const body =
      latestPreview.length > 0
        ? latestPreview
        : language === 'en'
          ? `${count} unread messages`
          : `${toBanglaDigits(count)}টি নতুন বার্তা`;
    return {
      title,
      body,
      url: safePath(newest.url || `/messages/${firstConversationId}`),
      tag: `bsdc-message-c-${firstConversationId}`,
      topic: `c-${firstConversationId}`,
      kind: 'message',
      conversationId: firstConversationId,
    };
  }

  const names = [
    ...new Set(sources.map((source) => cleanName(source.actorName, '')).filter(Boolean)),
  ];
  const lead = names[0] ?? (language === 'en' ? 'Someone' : 'কেউ একজন');
  const others = count - 1;

  const title =
    language === 'en'
      ? `${count} new notifications · BSDC`
      : `${toBanglaDigits(count)}টি নতুন বিজ্ঞপ্তি · BSDC`;

  const body =
    language === 'en'
      ? others === 1
        ? `${lead} and 1 other`
        : `${lead} and ${others} others`
      : others === 1
        ? `${lead} এবং আরও ১ জন`
        : `${lead} এবং আরও ${toBanglaDigits(others)} জন`;

  return {
    title,
    body,
    url: '/notifications',
    tag: 'bsdc-summary',
    topic: 'bsdc-summary',
  };
}

export type DigestCadence = 'hourly' | 'daily' | 'weekly';

export interface DigestCount {
  kind: NotificationKind;
  count: number;
}

const DIGEST_LABELS: Record<DigestCadence, { bn: string; en: string }> = {
  hourly: { bn: 'গত এক ঘণ্টার সারসংক্ষেপ', en: 'Your last hour' },
  daily: { bn: 'আজকের সারসংক্ষেপ', en: 'Your daily summary' },
  weekly: { bn: 'এই সপ্তাহের সারসংক্ষেপ', en: 'Your weekly summary' },
};

/**
 * The words for a scheduled digest.
 *
 * One banner, one line naming the busiest kind, one count: a member who chose a
 * digest asked for fewer notifications, not a longer one. Tapping it opens the
 * inbox, where every row is waiting.
 */
export function buildDigestWords(
  counts: readonly DigestCount[],
  cadence: DigestCadence,
  language: 'bn' | 'en',
): PushWords {
  const total = counts.reduce((sum, item) => sum + item.count, 0);
  const label = DIGEST_LABELS[cadence][language];
  const busiest = [...counts].sort((a, b) => b.count - a.count)[0];
  const busiestName = busiest === undefined ? undefined : NAMES[busiest.kind];
  const kindLabel = busiestName === undefined ? '' : busiestName[language];
  const body =
    language === 'en'
      ? total === 1
        ? `1 new notification${kindLabel ? ` · ${kindLabel}` : ''}`
        : `${total} new notifications${kindLabel ? ` · ${kindLabel}` : ''}`
      : total === 1
        ? `১টি নতুন বিজ্ঞপ্তি${kindLabel ? ` · ${kindLabel}` : ''}`
        : `${toBanglaDigits(total)}টি নতুন বিজ্ঞপ্তি${kindLabel ? ` · ${kindLabel}` : ''}`;
  return {
    title: `${label} · BSDC`,
    body,
    url: '/notifications',
    tag: `bsdc-digest-${cadence}`,
    topic: `bsdc-digest-${cadence}`,
    digest: true,
  };
}
