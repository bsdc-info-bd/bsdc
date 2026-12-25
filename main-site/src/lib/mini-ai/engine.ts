import {
  safeInternalPath,
  type InsightLanguage,
  type LocalizedText,
  type MemberInsights,
} from '@/lib/member-insights/types';

/**
 * The first Mini AI is intentionally a deterministic community assistant.
 * It never calls a model or an external API: keyword rules choose a safe BSDC
 * destination and the same Postgres guidance used by the streak screen.
 */
export interface MiniAiAnswer {
  text: LocalizedText;
  url?: string;
  source: 'deterministic-rules';
}

export const MINI_AI_QUICK_PROMPTS: ReadonlyArray<{
  id: string;
  label: LocalizedText;
  prompt: string;
}> = [
  {
    id: 'streak',
    label: { en: 'Keep my streak going', bn: 'আমার স্ট্রীক বজায় রাখুন' },
    prompt: 'How can I keep my streak going?',
  },
  {
    id: 'learn',
    label: { en: 'Continue learning', bn: 'শেখা চালিয়ে যান' },
    prompt: 'Help me continue learning',
  },
  {
    id: 'community',
    label: { en: 'Find a community', bn: 'কমিউনিটি খুঁজুন' },
    prompt: 'Find a group or event for me',
  },
  {
    id: 'privacy',
    label: { en: 'How does Mini AI work?', bn: 'Mini AI কীভাবে কাজ করে?' },
    prompt: 'How does Mini AI work?',
  },
];

function count(value: number, language: InsightLanguage): string {
  return new Intl.NumberFormat(language === 'bn' ? 'bn-BD' : 'en-US').format(value);
}

function includesAny(prompt: string, words: readonly string[]): boolean {
  return words.some((word) => prompt.includes(word));
}

function suggestion(insights: MemberInsights | null, condition: string) {
  return insights?.suggestions.find((item) => item.condition === condition);
}

function internalUrl(value: string | undefined, fallback: string): string {
  return safeInternalPath(value ?? fallback, fallback);
}

/** Pure and synchronous so the screen can work offline with cached insights. */
export function answerMiniAi(
  input: string,
  language: InsightLanguage,
  insights: MemberInsights | null,
): MiniAiAnswer {
  if (insights && !insights.miniAiEnabled) {
    return {
      source: 'deterministic-rules',
      text: {
        en: 'Mini AI is turned off for your account. You can turn it back on in your streak preferences.',
        bn: 'আপনার অ্যাকাউন্টে Mini AI বন্ধ আছে। আপনি আপনার স্ট্রীক পছন্দ থেকে আবার চালু করতে পারেন।',
      },
    };
  }

  const prompt = input.trim().toLocaleLowerCase(language === 'bn' ? 'bn-BD' : 'en-US');
  const current = count(insights?.currentStreak ?? 0, language);
  const longest = count(insights?.longestStreak ?? 0, language);
  const learning = suggestion(insights, 'learning_idle');
  const community = suggestion(insights, 'community_idle');
  const streak = suggestion(insights, 'streak_at_risk');

  const explainsMiniAi =
    prompt.includes('mini ai') &&
    includesAny(prompt, ['how', 'work', 'privacy', 'কাজ', 'কীভাবে', 'গোপনীয়']);
  if (
    explainsMiniAi ||
    includesAny(prompt, ['privacy', 'external', 'api', 'model', 'গোপনীয়', 'এআই'])
  ) {
    return {
      source: 'deterministic-rules',
      text: {
        en: 'Mini AI runs deterministic rules on BSDC infrastructure. It does not send your messages to a third-party LLM or external AI API. Recommendations come from your own activity and the local rule catalogue.',
        bn: 'Mini AI বিএসডিসি অবকাঠামোতে নির্ধারিত নিয়ম দিয়ে চলে। আপনার বার্তা তৃতীয় পক্ষের LLM বা বাহ্যিক AI API-তে পাঠানো হয় না। সুপারিশ আপনার নিজস্ব কার্যকলাপ ও স্থানীয় নিয়ম থেকে আসে।',
      },
    };
  }

  if (includesAny(prompt, ['streak', 'daily', 'today', 'check in', 'স্ট্রীক', 'दैनिक', 'আজ'])) {
    const guidance = streak?.body[language];
    return {
      source: 'deterministic-rules',
      url: '/streak',
      text: {
        en: `You are on a ${current}-day streak (longest: ${longest}). ${insights?.activeToday ? 'You have already checked in today.' : 'One meaningful action today keeps it going.'}${guidance ? ` ${guidance}` : ''}`,
        bn: `আপনার ${current} দিনের স্ট্রীক (সর্বোচ্চ: ${longest})। ${insights?.activeToday ? 'আজ আপনি চেক ইন করেছেন।' : 'আজ একটি অর্থপূর্ণ কাজ স্ট্রীক বজায় রাখবে।'}${guidance ? ` ${guidance}` : ''}`,
      },
    };
  }

  if (
    includesAny(prompt, ['learn', 'lesson', 'course', 'study', 'learning', 'শেখা', 'পাঠ', 'কোর্স'])
  ) {
    return {
      source: 'deterministic-rules',
      url: internalUrl(learning?.url, '/learn'),
      text: {
        en: learning
          ? learning.body.en
          : 'Choose a BSDC Academy course and continue with your next lesson. A small learning session counts toward your daily activity.',
        bn: learning
          ? learning.body.bn
          : 'বিএসডিসি একাডেমির একটি কোর্স বেছে নিন এবং পরবর্তী পাঠ চালিয়ে যান। ছোট শেখা সেশন আপনার দৈনিক কার্যকলাপ হিসেবে গণনা হবে।',
      },
    };
  }

  if (
    includesAny(prompt, [
      'group',
      'event',
      'community',
      'conversation',
      'গ্রুপ',
      'ইভেন্ট',
      'কমিউনিটি',
    ])
  ) {
    return {
      source: 'deterministic-rules',
      url: internalUrl(community?.url, '/groups'),
      text: {
        en: community
          ? community.body.en
          : 'Explore BSDC groups and events. Joining a conversation is a good way to share what you are building.',
        bn: community
          ? community.body.bn
          : 'বিএসডিসি গ্রুপ ও ইভেন্ট দেখুন। আপনি যা বানাচ্ছেন তা শেয়ার করতে আলোচনা ভালো জায়গা।',
      },
    };
  }

  if (includesAny(prompt, ['job', 'freelance', 'opportunity', 'work', 'চাকরি', 'ফ্রিল্যান্স'])) {
    const freelance = includesAny(prompt, ['freelance', 'ফ্রিল্যান্স']);
    return {
      source: 'deterministic-rules',
      url: freelance ? '/freelance' : '/jobs',
      text: {
        en: freelance
          ? 'Browse freelance gigs and find a project that matches your skills. Every opportunity stays inside BSDC.'
          : 'Browse the BSDC jobs board for local and remote opportunities. Your profile skills help you choose relevant roles.',
        bn: freelance
          ? 'আপনার দক্ষতার সঙ্গে মিলে এমন ফ্রিল্যান্স গিগ দেখুন। সব সুযোগ বিএসডিসির ভেতরেই থাকবে।'
          : 'বিএসডিসি জব বোর্ডে স্থানীয় ও remote সুযোগ দেখুন। আপনার প্রোফাইলের দক্ষতা প্রাসঙ্গিক ভূমিকায় সাহায্য করবে।',
      },
    };
  }

  if (includesAny(prompt, ['profile', 'bio', 'skill', 'profile', 'প্রোফাইল', 'দক্ষতা'])) {
    return {
      source: 'deterministic-rules',
      url: '/settings/account',
      text: {
        en: 'Add your skills, location and a short bio. A useful profile helps other members discover your work and collaborate.',
        bn: 'আপনার দক্ষতা, অবস্থান ও সংক্ষিপ্ত বায়ো যোগ করুন। তথ্যবহুল প্রোফাইল অন্য সদস্যদের আপনার কাজ খুঁজে পেতে সাহায্য করবে।',
      },
    };
  }

  if (includesAny(prompt, ['playground', 'code', 'snippet', 'playground', 'কোড'])) {
    return {
      source: 'deterministic-rules',
      url: '/playground',
      text: {
        en: 'Open the light split-pane Playground to try a snippet, compare code and share your work with the community.',
        bn: 'সাদা পটভূমির split-pane Playground খুলে snippet চেষ্টা করুন, কোড তুলনা করুন ও কমিউনিটির সঙ্গে কাজ শেয়ার করুন।',
      },
    };
  }

  if (includesAny(prompt, ['hello', 'help', 'what can you', 'হ্যালো', 'সাহায্য', 'কী করতে'])) {
    return {
      source: 'deterministic-rules',
      text: {
        en: 'I can help you keep your streak, continue a lesson, find a group or event, explore jobs, or improve your profile. Everything is deterministic and hosted by BSDC.',
        bn: 'আমি আপনার স্ট্রীক বজায় রাখা, পাঠ চালিয়ে যাওয়া, গ্রুপ বা ইভেন্ট খোঁজা, চাকরি দেখা বা প্রোফাইল উন্নত করার সাহায্য করতে পারি। সবকিছু নির্ধারিত ও বিএসডিসি দ্বারা হোস্টেড।',
      },
    };
  }

  const fallback = insights?.suggestions[0];
  return {
    source: 'deterministic-rules',
    url: internalUrl(fallback?.url, '/'),
    text: {
      en: fallback
        ? fallback.body.en
        : 'Try a quick prompt about your streak, learning, community, jobs or profile. I will guide you with BSDC rules, not a third-party model.',
      bn: fallback
        ? fallback.body.bn
        : 'আপনার স্ট্রীক, শেখা, কমিউনিটি, চাকরি বা প্রোফাইল সম্পর্কে দ্রুত প্রশ্ন চেষ্টা করুন। তৃতীয় পক্ষের মডেল নয়, বিএসডিসির নিয়ম অনুযায়ী গাইড করব।',
    },
  };
}
