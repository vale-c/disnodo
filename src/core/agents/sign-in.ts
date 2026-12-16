import { homedir } from 'node:os';
import type { AgentId } from '@shared/agents';
import { childEnvironment } from '../process/environment';
import { OwnedProcess, type ProcessExit } from '../process/owned-process';
import { shellQuote } from '../process/path';
import { WorkspaceError } from '../workspace/errors';
import { accountSupport } from './account-support';
import { agentExecutable } from './agents';

export interface SignInOutput {
  readonly text: string;
  readonly link?: string;
  readonly asksCode: boolean;
}

export interface SignInRun {
  readonly exited: Promise<ProcessExit>;
  readonly answer: (code: string) => void;
  readonly stop: () => Promise<void>;
}

const textLimit = 16 * 1024;

/** The CLI signs itself in, with the browser and its own storage. Disnodo passes on what it prints. */
export async function startSignIn(
  agent: AgentId,
  env: NodeJS.ProcessEnv,
  onOutput: (output: SignInOutput) => void,
): Promise<SignInRun> {
  const executable = await agentExecutable(env, agent);
  if (!executable) throw new WorkspaceError('The CLI is not installed.');
  const { owned, input, output, errors } = await OwnedProcess.startPiped({
    command: ['exec', ...[executable.path, ...accountSupport[agent].signIn].map(shellQuote)].join(
      ' ',
    ),
    cwd: homedir(),
    env: childEnvironment({ ...env, NO_COLOR: '1' }),
  });
  let raw = '';
  const read = (chunk: string) => {
    raw = (raw + chunk).slice(-textLimit);
    onOutput(signInOutput(raw));
  };
  output.setEncoding('utf8').on('data', read);
  errors.setEncoding('utf8').on('data', read);
  input.on('error', () => undefined);
  return {
    exited: owned.exited,
    answer: (code) => {
      input.write(`${code}\n`);
    },
    stop: async () => {
      await owned.stop({ graceMs: 1_000 });
    },
  };
}

/** Signs the account out with its own CLI, so a credential kept outside its home goes too. */
export async function signOut(agent: AgentId, env: NodeJS.ProcessEnv): Promise<boolean> {
  const executable = await agentExecutable(env, agent);
  if (!executable) return false;
  const owned = await OwnedProcess.start({
    command: ['exec', ...[executable.path, ...accountSupport[agent].signOut].map(shellQuote)].join(
      ' ',
    ),
    cwd: homedir(),
    env: childEnvironment({ ...env, NO_COLOR: '1' }),
  });
  const late = setTimeout(() => void owned.stop({ graceMs: 500 }), 15_000);
  const { code } = await owned.exited;
  clearTimeout(late);
  await owned.stop({ graceMs: 500 });
  return code === 0;
}

// eslint-disable-next-line no-control-regex
const escapes = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const links = /https?:\/\/[^\s"'<>)\]]+/g;

/** A sign-in link carries a one-time request, so it goes to a button and not into the text. */
export function signInOutput(raw: string): SignInOutput {
  const plain = raw.replace(escapes, '').replaceAll('\r\n', '\n').replaceAll('\r', '\n');
  // A link still being printed would open the wrong page.
  const whole = plain.slice(0, Math.max(plain.lastIndexOf('\n'), plain.lastIndexOf(' ')) + 1);
  const link = whole.match(links)?.findLast((each) => each.startsWith('https://'));
  const text = plain
    .replace(links, '')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '')
    .slice(-8)
    .join('\n');
  // Still on its line, so it waits for the answer.
  const asksCode = /\b(?:paste|enter)\b.*\bcode\b.*[>:?]\s*$/i.test(plain.split('\n').at(-1) ?? '');
  return { text, asksCode, ...(link && { link }) };
}
