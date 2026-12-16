import { z } from 'zod';
import { agentIds, type AgentId } from '@shared/agents';
import { ipc } from '@shared/ipc';
import type { UsageReading } from '@shared/usage';
import { availableAgents } from '../core/agents/agents';
import { isStale, readAgentUsage, settleUsage } from '../core/agents/usage';
import { broadcast, type IpcRouter } from './ipc';

export function registerUsageBridge(
  router: IpcRouter,
  environment: () => Promise<NodeJS.ProcessEnv>,
): () => Promise<void> {
  const shutdown = new AbortController();
  const checks = new Map<AgentId, Promise<void>>();
  const readings = new Map<AgentId, UsageReading>(
    agentIds.map((agent) => [agent, { agent, checking: false }]),
  );
  const update = (reading: UsageReading) => {
    readings.set(reading.agent, reading);
    if (!shutdown.signal.aborted) broadcast(ipc.usage.onChanged);
  };

  const check = async (before: UsageReading) => {
    update({ ...before, checking: true });
    const answer = await readAgentUsage(before.agent, environment, shutdown.signal);
    checks.delete(before.agent);
    update(settleUsage(before, answer));
  };

  // Known before Usage first opens, so it makes no room for a CLI that is not there.
  void environment()
    .then(availableAgents)
    .then((found) => {
      for (const reading of readings.values()) {
        const { agent, checking, usage } = reading;
        if (checking || usage || found.some(({ id }) => id === agent)) continue;
        const quota = { kind: 'unavailable', reason: 'missing-cli' } as const;
        update({ ...reading, usage: { agent, checkedAt: Date.now(), quota } });
      }
    })
    .catch(() => undefined);

  router.handle(ipc.usage.state, z.tuple([]), () => [...readings.values()]);
  router.handle(ipc.usage.refresh, z.tuple([z.enum(['all', 'stale'])]), ([scope]) => {
    for (const reading of [...readings.values()]) {
      if (checks.has(reading.agent)) continue;
      if (scope === 'all' || isStale(reading, Date.now()))
        checks.set(reading.agent, check(reading));
    }
  });
  return async () => {
    shutdown.abort();
    await Promise.all(checks.values());
  };
}
