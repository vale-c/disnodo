import { z } from 'zod';
import type { AccountId } from '@shared/accounts';
import { agentIds, type AgentId } from '@shared/agents';
import { ipc } from '@shared/ipc';
import type { UsageReading } from '@shared/usage';
import type { AccountStore } from '../core/agents/accounts';
import { availableAgents } from '../core/agents/agents';
import { isStale, readAgentUsage, settleUsage } from '../core/agents/usage';
import { broadcast, type IpcRouter } from './ipc';

export interface UsageBridge {
  /** The account may be someone else now: its last numbers say nothing. */
  forget(agent: AgentId, account: AccountId): void;
  /** Once no check of the account is under way. */
  settled(agent: AgentId, account: AccountId): Promise<void>;
  stop(): Promise<void>;
}

export function registerUsageBridge(
  router: IpcRouter,
  accounts: AccountStore,
  environment: () => Promise<NodeJS.ProcessEnv>,
): UsageBridge {
  const shutdown = new AbortController();
  const checks = new Map<string, Promise<void>>();
  const readings = new Map<string, UsageReading>();
  const keyOf = (agent: AgentId, account: AccountId) => `${agent}:${account}`;
  const all = () =>
    agentIds.flatMap((agent) =>
      accounts
        .list(agent)
        .map(
          ({ id }): UsageReading =>
            readings.get(keyOf(agent, id)) ?? { agent, account: id, checking: false },
        ),
    );
  const update = (reading: UsageReading) => {
    readings.set(keyOf(reading.agent, reading.account), reading);
    if (!shutdown.signal.aborted) broadcast(ipc.usage.onChanged);
  };

  const check = async (before: UsageReading) => {
    const { agent, account } = before;
    const key = keyOf(agent, account);
    const asked: UsageReading = { ...before, checking: true };
    update(asked);
    const answer = await readAgentUsage(
      agent,
      async () => (await accounts.launch(agent, account, await environment())).env,
      shutdown.signal,
    );
    // Forgotten meanwhile: the answer is for who it was.
    if (readings.get(key) !== asked) return;
    checks.delete(key);
    update(settleUsage(before, answer));
  };

  // Known before Usage first opens, so it makes no room for a CLI that is not there.
  void environment()
    .then(availableAgents)
    .then((found) => {
      for (const reading of all()) {
        const { agent, checking, usage } = reading;
        if (checking || usage || found.some(({ id }) => id === agent)) continue;
        const quota = { kind: 'unavailable', reason: 'missing-cli' } as const;
        update({ ...reading, usage: { agent, checkedAt: Date.now(), quota } });
      }
    })
    .catch(() => undefined);

  router.handle(ipc.usage.state, z.tuple([]), all);
  router.handle(ipc.usage.refresh, z.tuple([z.enum(['all', 'stale'])]), ([scope]) => {
    for (const reading of all()) {
      const key = keyOf(reading.agent, reading.account);
      if (checks.has(key)) continue;
      if (scope === 'all' || isStale(reading, Date.now())) checks.set(key, check(reading));
    }
  });
  return {
    forget: (agent, account) => {
      readings.delete(keyOf(agent, account));
      checks.delete(keyOf(agent, account));
      if (!shutdown.signal.aborted) broadcast(ipc.usage.onChanged);
    },
    settled: async (agent, account) => {
      await checks.get(keyOf(agent, account));
    },
    stop: async () => {
      shutdown.abort();
      await Promise.all(checks.values());
    },
  };
}
