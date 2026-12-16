import { describe, expect, it } from 'vitest';
import { defaultAccount } from '@shared/accounts';
import type { AgentUsage, UnavailableQuota } from '@shared/usage';
import { isStale, settleUsage } from './usage';

const known: AgentUsage = {
  agent: 'codex',
  checkedAt: 1_000,
  quota: { kind: 'available', groups: [] },
};
const unavailable = (reason: UnavailableQuota): AgentUsage => ({
  agent: 'codex',
  checkedAt: 2_000,
  quota: { kind: 'unavailable', reason },
});

describe('settleUsage', () => {
  it.each(['timed-out', 'failed'] as const)('keeps the last quota when a check %s', (reason) => {
    expect(
      settleUsage(
        { agent: 'codex', account: defaultAccount, checking: true, usage: known },
        unavailable(reason),
      ),
    ).toEqual({
      agent: 'codex',
      account: defaultAccount,
      checking: false,
      usage: known,
      refreshFailure: reason,
    });
  });

  it.each(['missing-cli', 'sign-in', 'unsupported', 'no-quota'] as const)(
    'drops the last quota when the answer is %s',
    (reason) => {
      const answer = unavailable(reason);
      expect(
        settleUsage(
          { agent: 'codex', account: defaultAccount, checking: true, usage: known },
          answer,
        ),
      ).toEqual({
        agent: 'codex',
        account: defaultAccount,
        checking: false,
        usage: answer,
      });
    },
  );

  it('clears an earlier failure once the quota is read again', () => {
    const before = {
      agent: 'codex',
      account: defaultAccount,
      checking: true,
      usage: known,
      refreshFailure: 'failed',
    } as const;
    const answer = { ...known, checkedAt: 3_000 };
    expect(settleUsage(before, answer)).toEqual({
      agent: 'codex',
      account: defaultAccount,
      checking: false,
      usage: answer,
    });
  });
});

it('reads again after a minute, or at once when there is no quota to show', () => {
  const reading = { agent: 'codex', account: defaultAccount, checking: false } as const;
  expect(isStale({ ...reading, usage: known }, 60_999)).toBe(false);
  expect(isStale({ ...reading, usage: known }, 61_000)).toBe(true);
  expect(isStale({ ...reading, usage: unavailable('sign-in') }, 2_001)).toBe(true);
  expect(isStale(reading, 0)).toBe(true);
});
