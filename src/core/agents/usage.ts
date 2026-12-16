import type { AgentId } from '@shared/agents';
import type { AgentUsage, UnavailableQuota, UsageReading } from '@shared/usage';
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

const freshMs = 60_000;

/** Reads one agent's quota through its own CLI. Never rejects. */
export async function readAgentUsage(
  agent: AgentId,
  environment: () => Promise<NodeJS.ProcessEnv>,
  signal: AbortSignal,
): Promise<AgentUsage> {
  const unavailable = (reason: UnavailableQuota): AgentUsage => ({
    agent,
    checkedAt: Date.now(),
    quota: { kind: 'unavailable', reason },
  });
  try {
    const env = await environment();
    const executable = await agentExecutable(env, agent);
    if (!executable) return unavailable('missing-cli');
    const result = await readers[agent]({ path: executable.path, env, signal });
    return { agent, checkedAt: Date.now(), ...result };
  } catch {
    return unavailable('failed');
  }
}

/** A check that got no answer says nothing about the quota, so the numbers before it stay. */
export function settleUsage(before: UsageReading, answer: AgentUsage): UsageReading {
  const { agent, account } = before;
  const { quota } = answer;
  const unanswered =
    quota.kind === 'unavailable' && (quota.reason === 'timed-out' || quota.reason === 'failed');
  return unanswered && before.usage?.quota.kind === 'available'
    ? { agent, account, checking: false, usage: before.usage, refreshFailure: quota.reason }
    : { agent, account, checking: false, usage: answer };
}

/** Anything but a recent quota is worth reading again: the developer may have just signed in. */
export function isStale({ usage }: UsageReading, now: number): boolean {
  return usage?.quota.kind !== 'available' || now - usage.checkedAt >= freshMs;
}
