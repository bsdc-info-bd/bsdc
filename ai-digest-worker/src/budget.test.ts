import { describe, expect, it } from 'vitest';
import {
  DAILY_GENERATION_CAP,
  NEURON_BUDGET,
  estimateNeuronsForGeneration,
  planPoolSize,
  tierForUsers,
} from './budget';

describe('tierForUsers', () => {
  it('generates one per member below 50 users', () => {
    expect(tierForUsers(0)).toBe(0);
    expect(tierForUsers(10)).toBe(10);
    expect(tierForUsers(49)).toBe(49);
  });

  it('steps through fixed tiers from 50 users upward', () => {
    expect(tierForUsers(50)).toBe(50);
    expect(tierForUsers(499)).toBe(50);
    expect(tierForUsers(500)).toBe(100);
    expect(tierForUsers(5_000)).toBe(200);
    expect(tierForUsers(50_000)).toBe(500);
    expect(tierForUsers(1_000_000)).toBe(1000);
    expect(tierForUsers(100_000_000)).toBe(1000);
  });
});

describe('planPoolSize', () => {
  it('caps a 10M-user run at the 1,000 tier', () => {
    const plan = planPoolSize({ activeUsers: 10_000_000, generatedToday: 0, neuronsToday: 0 });
    expect(plan.pool).toBe(1000);
  });

  it('never exceeds the 1,500 daily generation cap', () => {
    const plan = planPoolSize({ activeUsers: 100_000_000, generatedToday: 1400, neuronsToday: 0 });
    expect(plan.pool).toBe(100);
    expect(plan.reason).toBe('generation-cap');
  });

  it('opens the circuit breaker at the Neuron budget', () => {
    const plan = planPoolSize({
      activeUsers: 100_000,
      generatedToday: 0,
      neuronsToday: NEURON_BUDGET,
    });
    expect(plan.pool).toBe(0);
    expect(plan.circuitOpen).toBe(true);
    expect(plan.reason).toBe('neuron-budget');
  });

  it('shrinks the pool to the remaining Neuron headroom', () => {
    // 60 Neurons left → 10 generations at 6 Neurons each.
    const plan = planPoolSize({
      activeUsers: 10_000_000,
      generatedToday: 100,
      neuronsToday: NEURON_BUDGET - 60,
    });
    expect(plan.pool).toBe(10);
    expect(plan.reason).toBe('neuron-budget');
  });

  it('returns an empty-audience plan for zero users', () => {
    expect(planPoolSize({ activeUsers: 0, generatedToday: 0, neuronsToday: 0 })).toMatchObject({
      pool: 0,
      circuitOpen: false,
      reason: 'empty-audience',
    });
  });

  it('keeps a full day at 10M users inside both caps', () => {
    // Worst legal day: tier pool 1000, then a second run the same day.
    const first = planPoolSize({ activeUsers: 10_000_000, generatedToday: 0, neuronsToday: 0 });
    const second = planPoolSize({
      activeUsers: 10_000_000,
      generatedToday: first.pool,
      neuronsToday: first.pool * 6,
    });
    expect(first.pool + second.pool).toBeLessThanOrEqual(DAILY_GENERATION_CAP);
    expect(first.pool * 6 + second.pool * 6).toBeLessThanOrEqual(NEURON_BUDGET);
  });
});

describe('estimateNeuronsForGeneration', () => {
  it('uses the conservative estimate when usage is unreported', () => {
    expect(estimateNeuronsForGeneration()).toBe(6);
    expect(estimateNeuronsForGeneration(0)).toBe(6);
  });

  it('prices reported usage at ~150 tokens per Neuron', () => {
    expect(estimateNeuronsForGeneration(800)).toBe(6);
    expect(estimateNeuronsForGeneration(150)).toBe(1);
    expect(estimateNeuronsForGeneration(151)).toBe(2);
  });
});
