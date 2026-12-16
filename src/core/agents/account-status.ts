import { z } from 'zod';
import type { AccountStatus } from '@shared/accounts';
import type { AgentId } from '@shared/agents';
import { agentExecutable } from './agents';
import { readUsageMessages, runUsageProcess, type UsageProcess } from './usage-process';

const silent: AccountStatus = { kind: 'unknown', reason: 'The CLI did not answer.' };
const unread: AccountStatus = { kind: 'unknown', reason: 'This CLI version does not say.' };

const word = z.string().trim().min(1).max(200).nullish().catch(undefined);
const signedIn = (who?: string | null, detail?: string | null): AccountStatus => ({
  kind: 'signed-in',
  ...(who && { who }),
  ...(detail && { detail }),
});
const titled = (plan: string | null | undefined) =>
  plan?.replace(/[_-]+/g, ' ').replace(/\b[a-z]/g, (letter) => letter.toUpperCase());

const claudeStatus = z.object({
  loggedIn: z.boolean(),
  authMethod: word,
  apiKeySource: word,
  email: word,
  orgName: word,
  subscriptionType: word,
});

export function parseClaudeStatus(text: string): AccountStatus {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return unread;
  }
  const parsed = claudeStatus.safeParse(value);
  if (!parsed.success) return unread;
  const { loggedIn, authMethod, apiKeySource, email, orgName, subscriptionType } = parsed.data;
  if (!loggedIn) return { kind: 'signed-out' };
  // A key wins over a saved sign-in, so the email would name someone who is not used.
  if (apiKeySource) return signedIn(undefined, `API key from ${apiKeySource}`);
  if (authMethod && authMethod !== 'claude.ai' && !email)
    return signedIn(undefined, `Signed in by ${authMethod.replaceAll('_', ' ')}`);
  const plan = titled(subscriptionType);
  // A personal organization only repeats the email.
  const organization = orgName && email && !orgName.includes(email) ? orgName : undefined;
  return signedIn(email, [plan, organization].filter(Boolean).join(' · '));
}

export function parseGrokStatus(text: string): AccountStatus {
  if (/^You are not authenticated/im.test(text)) return { kind: 'signed-out' };
  const by = /^You are logged in with ([\w.-]+?)\.?\s*$/im.exec(text)?.[1];
  if (by) return signedIn(undefined, `Signed in with ${by}`);
  const key = /^You are using ([A-Z_]+)/m.exec(text)?.[1];
  return key ? signedIn(undefined, `API key from ${key}`) : unread;
}

export function parseAntigravityStatus(text: string): AccountStatus {
  if (/not signed in/i.test(text)) return { kind: 'signed-out' };
  const found = /Signed in as (\S+)(?: \(([^)]+)\))?/i.exec(text);
  return found ? signedIn(found[1], found[2]) : unread;
}

const codexReply = z.object({
  id: z.literal(2),
  error: z.unknown().optional(),
  result: z
    .object({
      account: z.object({ type: z.string(), email: word, planType: word }).nullable(),
      requiresOpenaiAuth: z.boolean().optional().catch(undefined),
    })
    .optional(),
});

async function readCodexStatus(process: UsageProcess): Promise<AccountStatus> {
  let status: AccountStatus | undefined;
  const { end } = await readUsageMessages(
    process,
    ['--no-daemon', 'app-server', '--listen', 'stdio://'],
    {
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'disnodo', title: 'Disnodo', version: '0.1.0' } },
    },
    (message, send) => {
      const { id } = z.object({ id: z.number() }).safeParse(message).data ?? {};
      if (id === 1) {
        send({ method: 'initialized' });
        send({ id: 2, method: 'account/read', params: { refreshToken: false } });
      }
      if (id !== 2) return false;
      const { data } = codexReply.safeParse(message);
      if (!data?.result) status = unread;
      else if (!data.result.account)
        status =
          data.result.requiresOpenaiAuth === false
            ? signedIn(undefined, 'Custom provider')
            : { kind: 'signed-out' };
      else {
        const { type, email, planType } = data.result.account;
        status =
          type === 'apiKey' ? signedIn(undefined, 'API key') : signedIn(email, titled(planType));
      }
      return true;
    },
  );
  return status ?? (end === 'timeout' ? silent : unread);
}

const said =
  (args: readonly string[], parse: (text: string) => AccountStatus) =>
  async (process: UsageProcess): Promise<AccountStatus> => {
    let text = '';
    const { end, stderr } = await runUsageProcess(process, args, (chunk) => {
      text += chunk;
      return false;
    });
    if (end === 'timeout') return silent;
    const status = parse(text);
    return status.kind === 'unknown' ? parse(stderr) : status;
  };

const readers: Record<AgentId, (process: UsageProcess) => Promise<AccountStatus>> = {
  claude: said(['auth', 'status'], parseClaudeStatus),
  codex: readCodexStatus,
  grok: said(['models'], parseGrokStatus),
  antigravity: said(['login', '--status'], parseAntigravityStatus),
};

/** Asks the agent's own CLI who is signed in. Never rejects. */
export async function readAccountStatus(
  agent: AgentId,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<AccountStatus> {
  try {
    const executable = await agentExecutable(env, agent);
    if (!executable) return { kind: 'unknown', reason: 'The CLI is not installed.' };
    return await readers[agent]({ path: executable.path, env, signal });
  } catch {
    return silent;
  }
}
