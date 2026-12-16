import { randomUUID } from 'node:crypto';
import { lstat, mkdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { accountNameLimit, defaultAccount, type AccountId } from '@shared/accounts';
import { agentName, type AgentId } from '@shared/agents';
import type { Preferences } from '../storage/preferences';
import { WorkspaceError } from '../workspace/errors';
import { accountSupport, type AccountHome } from './account-support';

export interface StoredAccount {
  readonly id: AccountId;
  readonly label: string;
  readonly named: boolean;
}

/** How one session runs as an account. */
export interface AccountLaunch {
  readonly account: AccountId;
  readonly env: NodeJS.ProcessEnv;
  /** Comes before the command on the launch line: the shell's startup files may set the same variables. */
  readonly prefix: readonly string[];
}

/** Which accounts exist and where each one's CLI home is. It never opens a credential. */
export class AccountStore {
  readonly #db: DatabaseSync;
  readonly #preferences: Preferences;
  readonly #root: string;
  readonly #removing = new Set<string>();

  constructor(db: DatabaseSync, preferences: Preferences, root: string) {
    this.#db = db;
    this.#preferences = preferences;
    this.#root = root;
  }

  list(agent: AgentId): [StoredAccount, ...StoredAccount[]] {
    const rows = this.#db
      .prepare(
        'SELECT id, name, who FROM agent_accounts WHERE agent = ? ORDER BY created_at, rowid',
      )
      .all(agent);
    const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
    const account = (row: (typeof rows)[number] | undefined, id: AccountId, place: string) => {
      const name = text(row?.['name']);
      return { id, label: name ?? text(row?.['who']) ?? place, named: name !== undefined };
    };
    const added = rows.filter((row) => row['id'] !== defaultAccount);
    return [
      account(
        rows.find((row) => row['id'] === defaultAccount),
        defaultAccount,
        'Account 1',
      ),
      ...added.map((row, index) =>
        account(row, String(row['id']) as AccountId, `Account ${index + 2}`),
      ),
    ];
  }

  has(agent: AgentId, id: AccountId): boolean {
    return this.list(agent).some((account) => account.id === id);
  }

  active(agent: AgentId): AccountId {
    const chosen = this.#preferences.get(`agent-account:${agent}`) as AccountId | undefined;
    return chosen !== undefined && this.has(agent, chosen) ? chosen : defaultAccount;
  }

  use(agent: AgentId, id: AccountId): void {
    this.#require(agent, id);
    this.#preferences.set(`agent-account:${agent}`, id);
  }

  add(agent: AgentId): AccountId {
    if (!accountSupport[agent].home)
      throw new WorkspaceError(`${agentName(agent)} keeps one sign-in for the whole computer.`);
    const id = randomUUID() as AccountId;
    this.#put(agent, id, {});
    return id;
  }

  /** An empty name returns to the account's identity. */
  rename(agent: AgentId, id: AccountId, text: string): void {
    this.#require(agent, id);
    const name = text.trim().slice(0, accountNameLimit);
    if (name && this.list(agent).some((other) => other.id !== id && other.label === name))
      throw new WorkspaceError(`Another ${agentName(agent)} account is called ${name}.`);
    this.#put(agent, id, { name });
  }

  /** Kept, so an account still says whose it is once its sign-in ends. */
  identify(agent: AgentId, id: AccountId, who: string | undefined): void {
    if (who !== undefined && this.has(agent, id)) this.#put(agent, id, { who });
  }

  /** The environment in which the account's CLI runs. */
  async launch(agent: AgentId, id: AccountId, env: NodeJS.ProcessEnv): Promise<AccountLaunch> {
    this.#require(agent, id);
    const { home } = accountSupport[agent];
    if (id === defaultAccount || !home) return { account: defaultAccount, env, prefix: [] };
    const folder = this.#folder(agent, id);
    await prepareHome(
      folder,
      home,
      env[home.variable] ?? join(env['HOME'] ?? homedir(), home.folder),
    );
    const own: NodeJS.ProcessEnv = { ...env, [home.variable]: folder };
    for (const name of home.overrides) own[name] = undefined;
    return {
      account: id,
      env: own,
      prefix: [
        'env',
        ...home.overrides.flatMap((name) => ['-u', name]),
        `${home.variable}=${folder}`,
      ],
    };
  }

  /** `signOut` runs while the home still exists. Safe to repeat after a failure. */
  async remove(agent: AgentId, id: AccountId, signOut: () => Promise<void>): Promise<void> {
    if (id === defaultAccount) throw new WorkspaceError('The default account cannot be removed.');
    this.#require(agent, id);
    const key = `${agent}:${id}`;
    this.#removing.add(key);
    try {
      await signOut().catch(() => undefined);
      // Links are removed as links: what they share stays in the default home.
      // eslint-disable-next-line no-restricted-syntax -- the account's own home, which the developer agreed to delete
      await rm(this.#folder(agent, id), { recursive: true, force: true });
      if (this.#preferences.get(`agent-account:${agent}`) === id)
        this.#preferences.set(`agent-account:${agent}`, defaultAccount);
      this.#db.prepare('DELETE FROM agent_accounts WHERE agent = ? AND id = ?').run(agent, id);
    } finally {
      this.#removing.delete(key);
    }
  }

  #folder(agent: AgentId, id: AccountId): string {
    return join(this.#root, agent, id);
  }

  #require(agent: AgentId, id: AccountId): void {
    if (!this.has(agent, id) || this.#removing.has(`${agent}:${id}`))
      throw new WorkspaceError(`That ${agentName(agent)} account was removed.`);
  }

  #put(agent: AgentId, id: AccountId, change: { name?: string; who?: string }): void {
    this.#db
      .prepare(
        `INSERT INTO agent_accounts (agent, id, name, who, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (agent, id) DO UPDATE SET
           name = coalesce(excluded.name, name), who = coalesce(excluded.who, who)`,
      )
      .run(agent, id, change.name ?? null, change.who ?? null, Date.now());
  }
}

/** Again before every launch, for what the developer has added to the default home since. */
async function prepareHome(folder: string, home: AccountHome, from: string): Promise<void> {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  for (const name of home.transcripts) await mkdir(join(from, name), { recursive: true });
  const share = async (name: string, kind: 'folder' | 'file') => {
    const source = await stat(join(from, name)).catch(() => undefined);
    if (!source || (kind === 'folder' ? !source.isDirectory() : !source.isFile())) return;
    // What the CLI has put there itself stays.
    if (await lstat(join(folder, name)).catch(() => undefined)) return;
    await symlink(join(from, name), join(folder, name)).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    });
  };
  for (const name of [...home.transcripts, ...home.shared.folders]) await share(name, 'folder');
  for (const name of home.shared.files) await share(name, 'file');
  if (home.seed) {
    await writeFile(join(folder, home.seed.file), home.seed.text, {
      flag: 'wx',
      mode: 0o600,
    }).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    });
  }
}
