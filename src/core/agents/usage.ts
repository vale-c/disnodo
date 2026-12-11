import { agentIds, type AgentId } from '@shared/agents';
import type { AgentUsage, UnavailableQuota } from '@shared/usage';
import { agentExecutable } from './agents';
import { readAntigravityQuota } from './antigravity-usage';
import { readCodexUsage } from './codex-usage';

export function readAgentUsage(env: NodeJS.ProcessEnv, signal: AbortSignal): Promise<AgentUsage[]> {
  return Promise.all(agentIds.map((agent) => readProvider(agent, env, signal)));
}

async function readProvider(
  agent: AgentId,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<AgentUsage> {
  const unavailable = (reason: UnavailableQuota): AgentUsage => ({
    agent,
    checkedAt: Date.now(),
    quota: { kind: 'unavailable', reason },
  });
  if (agent === 'claude' || agent === 'grok') return unavailable('native-only');
  try {
    const executable = await agentExecutable(env, agent);
    if (!executable) return unavailable('missing-cli');
    const process = { path: executable.path, env, signal };
    const result =
      agent === 'codex'
        ? await readCodexUsage(process)
        : { quota: await readAntigravityQuota(process) };
    return { agent, checkedAt: Date.now(), ...result };
  } catch {
    return unavailable('failed');
  }
}
