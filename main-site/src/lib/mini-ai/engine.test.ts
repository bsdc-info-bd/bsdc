import { describe, expect, it } from 'vitest';
import type { MemberInsights } from '@/lib/member-insights/types';
import { answerMiniAi, MINI_AI_QUICK_PROMPTS } from './engine';

const insights: MemberInsights = {
  timezone: 'Asia/Dhaka',
  timezoneSource: 'device',
  currentStreak: 4,
  longestStreak: 7,
  activeToday: false,
  lastActiveDate: '2026-12-24',
  activeDates: ['2026-12-24'],
  reminderEnabled: true,
  reminderTime: '09:00',
  miniAiEnabled: true,
  suggestions: [
    {
      key: 'learning',
      condition: 'learning_idle',
      title: { en: 'Continue learning', bn: 'শেখা চালিয়ে যান' },
      body: { en: 'Pick up your next lesson.', bn: 'আপনার পরবর্তী পাঠ শুরু করুন।' },
      url: '/learn',
    },
  ],
};

describe('deterministic Mini AI', () => {
  it('answers the same input identically without an external service', () => {
    const first = answerMiniAi('How can I keep my streak going?', 'en', insights);
    const second = answerMiniAi('How can I keep my streak going?', 'en', insights);
    expect(first).toEqual(second);
    expect(first.source).toBe('deterministic-rules');
    expect(first.url).toBe('/streak');
    expect(first.text.en).toContain('4-day streak');
  });

  it('returns Bangla guidance and uses the member language', () => {
    const answer = answerMiniAi('শেখা চালিয়ে যেতে সাহায্য করুন', 'bn', insights);
    expect(answer.url).toBe('/learn');
    expect(answer.text.bn).toContain('পরবর্তী পাঠ');
  });

  it('uses safe internal destinations even for malformed cached guidance', () => {
    const unsafe: MemberInsights = {
      ...insights,
      suggestions: [{ ...insights.suggestions[0]!, url: 'https://example.com/steal' }],
    };
    expect(answerMiniAi('help me continue learning', 'en', unsafe).url).toBe('/learn');
    expect(answerMiniAi('find a group or event', 'en', unsafe).url).toBe('/groups');
  });

  it('does not answer or expose cached guidance when Mini AI is disabled', () => {
    const disabled: MemberInsights = {
      ...insights,
      miniAiEnabled: false,
      suggestions: [{ ...insights.suggestions[0]!, url: 'https://example.com/private' }],
    };
    const answer = answerMiniAi('help me continue learning', 'en', disabled);
    expect(answer.url).toBeUndefined();
    expect(answer.text.en).toContain('turned off');
    expect(answer.text.en).not.toContain('Pick up your next lesson');
  });

  it('explains the local-only rule engine', () => {
    const answer = answerMiniAi('How does Mini AI work?', 'en', null);
    expect(answer.text.en).toContain('does not send');
    expect(answer.url).toBeUndefined();
  });

  it('provides bilingual quick prompts', () => {
    expect(MINI_AI_QUICK_PROMPTS.length).toBeGreaterThanOrEqual(4);
    for (const prompt of MINI_AI_QUICK_PROMPTS) {
      expect(prompt.label.en).toBeTruthy();
      expect(prompt.label.bn).toBeTruthy();
    }
  });
});
