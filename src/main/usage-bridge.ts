import { z } from 'zod';
import { ipc } from '@shared/ipc';
import type { AgentUsage } from '@shared/usage';
import { readAgentUsage } from '../core/agents/usage';
import type { IpcRouter } from './ipc';

export function registerUsageBridge(
  router: IpcRouter,
  environment: () => Promise<NodeJS.ProcessEnv>,
): () => Promise<void> {
  const shutdown = new AbortController();
  let inFlight: Promise<AgentUsage[]> | undefined;
  router.handle(ipc.usage.read, z.tuple([]), () => {
    inFlight ??= environment()
      .then((env) => readAgentUsage(env, shutdown.signal))
      .finally(() => {
        inFlight = undefined;
      });
    return inFlight;
  });
  return async () => {
    shutdown.abort();
    await inFlight;
  };
}
