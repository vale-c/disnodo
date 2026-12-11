import { agentIds, type AgentId } from '@shared/agents';
import type { AgentUsage, UnavailableQuota } from '@shared/usage';
import { agentExecutable } from './agents';
import { readAntigravityQuota } from './antigravity-usage';
import { readClaudeQuota } from './claude-usage';
import { readCodexUsage } from './codex-usage';
import { readGrokUsage } from './grok-usage';
import type { UsageProcess } from './usage-process';

const readers = {
  antigravity: async (process) => ({ quota: await readAntigravityQuota(process) }),
  claude: async (process) => ({ quota: await readClaudeQuota(process) }),
  codex: readCodexUsage,
  grok: readGrokUsage,
} satisfies Record<
  AgentId,
  (process: UsageProcess) => Promise<Omit<AgentUsage, 'agent' | 'checkedAt'>>
>;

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
  try {
    const executable = await agentExecutable(env, agent);
    if (!executable) return unavailable('missing-cli');
    const result = await readers[agent]({ path: executable.path, env, signal });
    return { agent, checkedAt: Date.now(), ...result };
  } catch {
    return unavailable('failed');
  }
}
