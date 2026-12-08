/**
 * Pure, deterministic Smart Suggestions engine backed exclusively by real member,
 * listing, and draft inputs (100% parity with Android `BsdcSuggestionsEngine.kt`).
 */

export interface SkillMatchResult {
  scorePct: number;
  matched: string[];
  missing: string[];
}

export interface ProfileCompletenessInput {
  displayName?: string | null;
  bio?: string | null;
  avatarUrl?: string | null;
  skills?: readonly string[] | null;
  location?: string | null;
  emailVerified?: boolean;
}

export interface ProfileCompletenessStep {
  id: 'name' | 'avatar' | 'bio' | 'skills' | 'location' | 'email';
  done: boolean;
  labelEn: string;
  labelBn: string;
  weight: number;
}

export interface ProfileCompletenessResult {
  scorePct: number;
  steps: ProfileCompletenessStep[];
  nextStep: ProfileCompletenessStep | null;
}

export interface ComposerAssistantHint {
  detectedLanguage: 'bn' | 'en' | 'mixed';
  suggestedTags: string[];
  missingAltTextCount: number;
  readTimeMinutes: number;
}

function normalizeToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u0980-\u09ff+#.-]/g, '');
}

/**
 * Computes skill overlap percentage between a member's skills and a job/gig's
 * required skills (returns 0 when target requires none).
 */
export function computeSkillOverlap(
  memberSkills: readonly string[],
  requiredSkills: readonly string[],
): SkillMatchResult {
  const cleanRequired = Array.from(
    new Map(
      requiredSkills
        .map((s) => [normalizeToken(s), s.trim()] as const)
        .filter(([k]) => k.length > 0),
    ).entries(),
  );

  if (cleanRequired.length === 0) {
    return { scorePct: 0, matched: [], missing: [] };
  }

  const memberSet = new Set(memberSkills.map(normalizeToken).filter(Boolean));
  const matched: string[] = [];
  const missing: string[] = [];

  for (const [key, display] of cleanRequired) {
    if (memberSet.has(key)) matched.push(display);
    else missing.push(display);
  }

  return {
    scorePct: Math.round((matched.length / cleanRequired.length) * 100),
    matched,
    missing,
  };
}

/** Deterministic weighted profile completeness meter + next recommended step. */
export function computeProfileCompleteness(
  input: ProfileCompletenessInput,
): ProfileCompletenessResult {
  const steps: ProfileCompletenessStep[] = [
    {
      id: 'name',
      done: Boolean(input.displayName && input.displayName.trim().length >= 2),
      labelEn: 'Add display name',
      labelBn: 'নাম যুক্ত করুন',
      weight: 15,
    },
    {
      id: 'avatar',
      done: Boolean(input.avatarUrl && input.avatarUrl.trim().length > 0),
      labelEn: 'Upload profile photo',
      labelBn: 'প্রোফাইল ছবি দিন',
      weight: 20,
    },
    {
      id: 'bio',
      done: Boolean(input.bio && input.bio.trim().length >= 16),
      labelEn: 'Write a short bio',
      labelBn: 'সংক্ষিপ্ত পরিচিতি লিখুন',
      weight: 20,
    },
    {
      id: 'skills',
      done: (input.skills?.filter((s) => s.trim().length > 0).length ?? 0) >= 2,
      labelEn: 'Add at least 2 skills',
      labelBn: 'অন্তত ২টি দক্ষতা যোগ করুন',
      weight: 20,
    },
    {
      id: 'location',
      done: Boolean(input.location && input.location.trim().length >= 2),
      labelEn: 'Set city or district',
      labelBn: 'শহর বা জেলা যুক্ত করুন',
      weight: 10,
    },
    {
      id: 'email',
      done: Boolean(input.emailVerified),
      labelEn: 'Verify email address',
      labelBn: 'ইমেইল যাচাই করুন',
      weight: 15,
    },
  ];

  const earned = steps.reduce((sum, s) => sum + (s.done ? s.weight : 0), 0);
  const total = steps.reduce((sum, s) => sum + s.weight, 0);
  return {
    scorePct: total > 0 ? Math.round((earned / total) * 100) : 0,
    steps,
    nextStep: steps.find((s) => !s.done) ?? null,
  };
}

const KEYWORD_TAG_MAP: ReadonlyArray<{ pattern: RegExp; tag: string }> = [
  { pattern: /\b(react|nextjs|vite|typescript|frontend)\b/i, tag: 'webdev' },
  { pattern: /\b(kotlin|android|compose|jetpack)\b/i, tag: 'android' },
  { pattern: /\b(supabase|postgres|sql|database)\b/i, tag: 'database' },
  { pattern: /\b(ai|ml|llm|python|pytorch)\b/i, tag: 'ai' },
  { pattern: /\b(job|hiring|vacancy|career)\b|চাকরি|নিয়োগ/i, tag: 'jobs' },
  { pattern: /\b(freelance|gig|client|portfolio)\b|ফ্রিল্যান্স/i, tag: 'gigs' },
  { pattern: /\b(security|owasp|privacy|rls)\b|নিরাপত্তা/i, tag: 'security' },
  { pattern: /\b(sylhet|dhaka|chattogram|bangladesh)\b|সিলেট|ঢাকা|বাংলাদেশ/i, tag: 'bangladesh' },
];

/**
 * Lightweight client-side composer assistant: detects Bangla/English/mixed
 * script, suggests hashtags (without overwriting existing tags), counts attached
 * images missing alt text, and estimates read time.
 */
export function analyzeComposerDraft(
  text: string,
  existingTags: readonly string[] = [],
  attachments: ReadonlyArray<{ alt?: string | null }> = [],
): ComposerAssistantHint {
  const bnChars = (text.match(/[\u0980-\u09ff]/g) ?? []).length;
  const enChars = (text.match(/[a-zA-Z]/g) ?? []).length;
  let detectedLanguage: 'bn' | 'en' | 'mixed' = 'en';
  if (bnChars > 0 && enChars > 0) {
    const ratio = bnChars / (bnChars + enChars);
    detectedLanguage = ratio >= 0.75 ? 'bn' : ratio <= 0.25 ? 'en' : 'mixed';
  } else if (bnChars > 0) {
    detectedLanguage = 'bn';
  }

  const existing = new Set(existingTags.map(normalizeToken));
  const inlineTags = (text.match(/#([a-zA-Z0-9\u0980-\u09ff_-]{2,32})/g) ?? []).map((m) =>
    m.slice(1).toLowerCase(),
  );
  const suggested: string[] = [];
  for (const t of inlineTags) {
    if (!existing.has(normalizeToken(t)) && !suggested.includes(t)) suggested.push(t);
  }
  for (const rule of KEYWORD_TAG_MAP) {
    if (rule.pattern.test(text) && !existing.has(rule.tag) && !suggested.includes(rule.tag)) {
      suggested.push(rule.tag);
    }
    if (suggested.length >= 5) break;
  }

  const missingAltTextCount = attachments.filter(
    (a) => !a.alt || a.alt.trim().length < 2,
  ).length;
  const words = text.trim().length === 0 ? 0 : text.trim().split(/\s+/).length;
  const readTimeMinutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / 180));

  return {
    detectedLanguage,
    suggestedTags: suggested.slice(0, 5),
    missingAltTextCount,
    readTimeMinutes,
  };
}
