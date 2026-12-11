import { describe, expect, it } from 'vitest';
import { parseCodexQuota } from './codex-usage';

const includedQuota = {
  limitId: 'codex',
  primary: { usedPercent: 51, windowDurationMins: 300 },
  secondary: { usedPercent: 8, windowDurationMins: 10080 },
};
const modelQuota = {
  limitId: 'model',
  limitName: 'Model quota',
  primary: { usedPercent: 20, windowDurationMins: 300 },
  rateLimitReachedType: 'rate_limit_reached',
};

describe('parseCodexQuota', () => {
  it.each([true, null, undefined])('shows quota windows with permission %s', (allowed) => {
    const rateLimits = { ...includedQuota, spendControlReached: true, rateLimitReachedType: null };
    expect(
      parseCodexQuota({
        ordinaryUsageAllowed: allowed,
        rateLimits,
        rateLimitsByLimitId: { codex: rateLimits, model: modelQuota },
      }),
    ).toEqual({
      kind: 'available',
      groups: [
        {
          id: 'codex',
          name: 'Included quota',
          windows: [
            { id: 'primary', name: '5h', kind: 'measured', remainingPercent: 49 },
            { id: 'secondary', name: 'Weekly', kind: 'measured', remainingPercent: 92 },
          ],
        },
        {
          id: 'model',
          name: 'Model quota',
          windows: [{ id: 'primary', name: '5h', kind: 'measured', remainingPercent: 80 }],
        },
      ],
    });
  });

  it.each([
    ['rate_limit_reached', 'included-quota-exhausted'],
    ['workspace_owner_credits_depleted', 'workspace-credits-depleted'],
    ['workspace_member_credits_depleted', 'workspace-member-credits-depleted'],
    ['workspace_owner_usage_limit_reached', 'workspace-spend-cap'],
    ['workspace_member_usage_limit_reached', 'workspace-member-spend-cap'],
    ['unfamiliar_limit', 'included-usage-unavailable'],
    [null, 'included-usage-unavailable'],
  ])('reports %s after explicit denial, even without quota windows', (cause, restriction) => {
    expect(
      parseCodexQuota({
        ordinaryUsageAllowed: false,
        rateLimits: { rateLimitReachedType: cause, spendControlReached: true },
      }),
    ).toEqual({ kind: 'available', groups: [], restriction });
  });

  it('keeps an explicit account denial when quota data is absent', () => {
    expect(parseCodexQuota({ ordinaryUsageAllowed: false })).toEqual({
      kind: 'available',
      groups: [],
      restriction: 'included-usage-unavailable',
    });
  });
});
