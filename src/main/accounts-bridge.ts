import type { WebContents } from 'electron';
import { z } from 'zod';
import {
  accountNameLimit,
  defaultAccount,
  type AccountId,
  type AgentAccount,
  type SignIn,
} from '@shared/accounts';
import { agentIds, agentName, agentProvider, type AgentId } from '@shared/agents';
import { ipc } from '@shared/ipc';
import { accountSupport } from '../core/agents/account-support';
import type { AccountStore } from '../core/agents/accounts';
import { signOut, startSignIn, type SignInRun } from '../core/agents/sign-in';
import type { TerminalHost } from '../core/terminal/terminal-host';
import { WorkspaceError } from '../core/workspace/errors';
import { messageBox } from './confirmation';
import { AccountChecks } from './account-checks';
import { attempt, broadcast, coalesce, type IpcRouter } from './ipc';
import { accountId } from './terminal-bridge';

const agent = z.enum(agentIds);
const schemas = {
  none: z.tuple([]),
  check: z.tuple([z.enum(['all', 'several'])]),
  agent: z.tuple([agent]),
  account: z.tuple([agent, accountId]),
  rename: z.tuple([agent, accountId, z.string().max(accountNameLimit)]),
  signIn: z.tuple([agent, accountId.nullable()]),
  // One line: a line break would answer the CLI's next question too.
  answer: z.tuple([z.string().regex(/^[^\r\n\0]{1,4096}$/)]),
};

interface Attempt {
  shown: SignIn;
  run?: SignInRun;
  cancelled: boolean;
  settled: Promise<void>;
}

interface AccountsBridgeOptions {
  readonly accounts: AccountStore;
  readonly terminals: TerminalHost;
  readonly environment: () => Promise<NodeJS.ProcessEnv>;
  /** The account may now be someone else, or gone. */
  readonly onIdentityChanged: (agent: AgentId, account: AccountId) => void;
  /** Once nothing else runs the account's CLI. */
  readonly settled: (agent: AgentId, account: AccountId) => Promise<void>;
}

/** Read through a call: it changes while `runSignIn` waits. */
async function stopIfCancelled({ cancelled, run }: Attempt): Promise<void> {
  if (cancelled) await run?.stop();
}

/** Returns what stops a sign-in and the checks still running. */
export function registerAccountsBridge(
  router: IpcRouter,
  { accounts, terminals, environment, onIdentityChanged, settled }: AccountsBridgeOptions,
): () => Promise<void> {
  let current: Attempt | undefined;
  const changed = coalesce(30, () => {
    broadcast(ipc.accounts.onChanged);
  });
  const checks = new AccountChecks(accounts, environment, changed);

  const using = (agent: AgentId, id: AccountId) =>
    terminals
      .living()
      .filter((session) => session.agent === agent && (session.account ?? defaultAccount) === id)
      .length;
  const sessions = (count: number) =>
    count === 1 ? '1 running session' : `${count} running sessions`;
  const labelOf = (agent: AgentId, id: AccountId) =>
    accounts.list(agent).find((account) => account.id === id)?.label ?? 'this account';
  const command = (agent: AgentId) => agentProvider(agent).commands[0];

  const confirm = async (
    contents: WebContents,
    message: string,
    details: readonly (string | false)[],
    button: string,
  ) => {
    const { response } = await messageBox(contents, {
      type: 'warning',
      message,
      detail: details.filter(Boolean).join('\n\n'),
      buttons: [button, 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    return response === 0;
  };

  const requireIdle = () => {
    if (current && current.shown.state !== 'failed')
      throw new WorkspaceError(
        `Finish or cancel the ${agentName(current.shown.agent)} sign-in first.`,
      );
    current = undefined;
  };

  const cleanups = new Set<Promise<void>>();
  /** Tracked, so a quit waits for it. */
  const forget = (agent: AgentId, id: AccountId, base: NodeJS.ProcessEnv) => {
    const cleanup = remove(agent, id, base).finally(() => cleanups.delete(cleanup));
    cleanups.add(cleanup);
    return cleanup;
  };
  const remove = async (agent: AgentId, id: AccountId, base: NodeJS.ProcessEnv) => {
    const env = accounts.environment(agent, id, base);
    await accounts.remove(agent, id, async () => {
      await Promise.all([checks.settled(agent, id), settled(agent, id)]);
      await signOut(agent, env);
    });
    checks.forget(agent, id);
    onIdentityChanged(agent, id);
    changed();
  };

  const runSignIn = async (attempt: Attempt) => {
    const { agent, account, adding } = attempt.shown;
    const show = (change: Partial<SignIn>) => {
      attempt.shown = { ...attempt.shown, ...change };
      changed();
    };
    let succeeded = false;
    try {
      const { env } = await accounts.prepare(agent, account, await environment());
      if (!attempt.cancelled) {
        attempt.run = await startSignIn(agent, env, ({ text, ...rest }) => {
          show({ output: text, ...rest });
        });
        // A cancel while it started found nothing to stop.
        await stopIfCancelled(attempt);
        const { code } = await attempt.run.exited;
        show({ state: 'checking' });
        // Whatever it left behind, such as a local server, must not outlive it.
        await attempt.run.stop();
        const status = await checks.again(agent, account);
        succeeded = code === 0 && status.kind !== 'signed-out' && !attempt.cancelled;
        if (succeeded) accounts.keep(agent, account);
        onIdentityChanged(agent, account);
      }
    } catch (error) {
      show({ output: error instanceof Error ? error.message : String(error) });
    }
    if (succeeded || attempt.cancelled) {
      if (current === attempt) current = undefined;
    } else {
      show({
        state: 'failed',
        output: attempt.shown.output || `${command(agent)} ended without signing in.`,
      });
    }
    // Nobody to keep: an account exists once it has signed in.
    if (adding && !succeeded)
      await forget(agent, account, await environment()).catch(() => undefined);
    changed();
  };

  const cancel = async () => {
    const attempt = current;
    if (!attempt) return;
    if (attempt.shown.state === 'failed') current = undefined;
    else {
      attempt.cancelled = true;
      await attempt.run?.stop();
      await attempt.settled;
    }
    changed();
  };

  router.handle(ipc.accounts.state, schemas.none, () => ({
    agents: agentIds.map((agent) => {
      const [first, ...added] = accounts.list(agent).map((account): AgentAccount => {
        const { status, checking = false } = checks.known(agent, account.id) ?? {};
        return { ...account, checking, ...(status && { status }) };
      }) as [AgentAccount, ...AgentAccount[]];
      return {
        agent,
        several: accountSupport[agent].home !== undefined,
        active: accounts.active(agent),
        accounts: [first, ...added] as const,
      };
    }),
    signIn: current?.shown ?? null,
  }));
  router.handle(ipc.accounts.check, schemas.check, ([scope]) => {
    checks.start(scope);
  });
  router.handle(ipc.accounts.use, schemas.account, ([agent, id]) =>
    attempt(() => {
      accounts.use(agent, id);
      changed();
    }),
  );
  router.handle(ipc.accounts.rename, schemas.rename, ([agent, id, name]) =>
    attempt(() => {
      accounts.rename(agent, id, name);
      changed();
    }),
  );
  router.handle(ipc.accounts.signIn, schemas.signIn, ([agent, id], contents) =>
    attempt(async () => {
      requireIdle();
      if (id !== null) {
        const running = using(agent, id);
        const status = checks.known(agent, id)?.status?.kind;
        const there = status === 'signed-in';
        const shared = id === defaultAccount;
        if (
          (running > 0 || status !== 'signed-out') &&
          !(await confirm(
            contents,
            `Sign in to ${agentName(agent)} again?`,
            [
              there
                ? `The new sign-in replaces ${labelOf(agent, id)}.`
                : status !== 'signed-out' && 'The new sign-in replaces the one it may have now.',
              shared && `${command(agent)} uses it everywhere on this computer.`,
              running > 0 && `${sessions(running)} will use the new sign-in too.`,
            ],
            'Sign in again',
          ))
        )
          return false;
        requireIdle();
      }
      const account = id ?? accounts.add(agent);
      const started: Attempt = {
        shown: {
          agent,
          account,
          adding: id === null,
          state: 'running',
          output: '',
          asksCode: false,
        },
        cancelled: false,
        settled: Promise.resolve(),
      };
      current = started;
      started.settled = runSignIn(started);
      changed();
      return true;
    }),
  );
  router.handle(ipc.accounts.answer, schemas.answer, ([code]) => {
    if (current?.shown.state === 'running') current.run?.answer(code.trim());
  });
  router.handle(ipc.accounts.cancelSignIn, schemas.none, cancel);
  router.handle(ipc.accounts.signOut, schemas.agent, ([agent], contents) =>
    attempt(async () => {
      requireIdle();
      const running = using(agent, defaultAccount);
      const agreed = await confirm(
        contents,
        `Sign out of ${agentName(agent)}?`,
        [
          `${command(agent)} will be signed out everywhere on this computer.`,
          running > 0 && `${sessions(running)} will lose the sign-in too.`,
        ],
        'Sign out',
      );
      if (!agreed) return false;
      const done = await signOut(agent, await environment());
      const status = await checks.again(agent, defaultAccount);
      onIdentityChanged(agent, defaultAccount);
      if (status.kind === 'signed-in')
        throw new WorkspaceError(
          done && status.detail?.startsWith('API key')
            ? `${agentName(agent)} still has an ${status.detail}.`
            : `${command(agent)} did not sign out. Try it in a terminal.`,
        );
      return true;
    }),
  );
  router.handle(ipc.accounts.remove, schemas.account, ([agent, id], contents) =>
    attempt(async () => {
      const label = labelOf(agent, id);
      const refuseWhileUsed = () => {
        const running = using(agent, id);
        if (running > 0)
          throw new WorkspaceError(
            `${label} has ${sessions(running)}. Close ${running === 1 ? 'it' : 'them'} first.`,
          );
      };
      if (current?.shown.account === id) requireIdle();
      refuseWhileUsed();
      const agreed = await confirm(
        contents,
        `Remove ${label} from ${agentName(agent)}?`,
        [
          'Disnodo signs it out and deletes its sign-in from this computer.',
          'Its conversations stay on disk, but Disnodo cannot reopen them.',
        ],
        'Remove',
      );
      if (!agreed) return false;
      const base = await environment();
      // Nothing waits between this and the account being marked as going.
      refuseWhileUsed();
      await forget(agent, id, base);
      return true;
    }),
  );

  for (const { agent, id } of accounts.pending())
    void environment()
      .then((base) => forget(agent, id, base))
      .catch(() => undefined);

  return async () => {
    await cancel().catch(() => undefined);
    await Promise.allSettled(cleanups);
    await checks.stop();
  };
}
