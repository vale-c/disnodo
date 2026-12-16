import type { AccountId, AccountStatus } from '@shared/accounts';
import { agentIds, type AgentId } from '@shared/agents';
import { readAccountStatus } from '../core/agents/account-status';
import type { AccountStore } from '../core/agents/accounts';

const freshMs = 15_000;

interface Known {
  readonly status?: AccountStatus;
  readonly checking: boolean;
  readonly checkedAt: number;
}

/** Who each account is, as its own CLI last said. */
export class AccountChecks {
  readonly #accounts: AccountStore;
  readonly #environment: () => Promise<NodeJS.ProcessEnv>;
  readonly #changed: () => void;
  readonly #shutdown = new AbortController();
  readonly #known = new Map<string, Known>();
  readonly #running = new Map<string, Promise<AccountStatus>>();

  constructor(
    accounts: AccountStore,
    environment: () => Promise<NodeJS.ProcessEnv>,
    changed: () => void,
  ) {
    this.#accounts = accounts;
    this.#environment = environment;
    this.#changed = changed;
  }

  known(agent: AgentId, id: AccountId): Known | undefined {
    return this.#known.get(keyOf(agent, id));
  }

  forget(agent: AgentId, id: AccountId): void {
    this.#known.delete(keyOf(agent, id));
  }

  start(scope: 'all' | 'several'): void {
    for (const agent of agentIds) {
      if (scope === 'several' && this.#accounts.list(agent).length === 1) continue;
      void this.#each(agent, (last) =>
        scope === 'several' ? !last : !last || Date.now() - last.checkedAt >= freshMs,
      );
    }
  }

  /** A check already under way may have read what was there before. */
  async again(agent: AgentId, id: AccountId): Promise<AccountStatus> {
    await this.#running.get(keyOf(agent, id));
    return this.#check(agent, id);
  }

  /** Once no check of the account is under way. */
  async settled(agent: AgentId, id: AccountId): Promise<void> {
    await this.#running.get(keyOf(agent, id));
  }

  async stop(): Promise<void> {
    this.#shutdown.abort();
    await Promise.allSettled(this.#running.values());
  }

  /** One account after another, so an agent with many does not start them all at once. */
  async #each(agent: AgentId, worth: (last: Known | undefined) => boolean): Promise<void> {
    for (const { id } of this.#accounts.list(agent)) {
      if (this.#shutdown.signal.aborted) return;
      if (worth(this.known(agent, id))) await this.#check(agent, id);
    }
  }

  #check(agent: AgentId, id: AccountId): Promise<AccountStatus> {
    const key = keyOf(agent, id);
    const running = this.#running.get(key);
    if (running) return running;
    this.#known.set(key, { ...this.#known.get(key), checking: true, checkedAt: Date.now() });
    this.#changed();
    const read = this.#read(agent, id).then((status) => {
      this.#running.delete(key);
      if (this.#shutdown.signal.aborted) return status;
      if (this.#accounts.exists(agent, id)) {
        this.#known.set(key, { status, checking: false, checkedAt: Date.now() });
        if (status.kind === 'signed-in') this.#accounts.identify(agent, id, status.who);
      } else {
        this.#known.delete(key);
      }
      this.#changed();
      return status;
    });
    this.#running.set(key, read);
    return read;
  }

  async #read(agent: AgentId, id: AccountId): Promise<AccountStatus> {
    try {
      const { env } = await this.#accounts.prepare(agent, id, await this.#environment());
      return await readAccountStatus(agent, env, this.#shutdown.signal);
    } catch (error) {
      return { kind: 'unknown', reason: error instanceof Error ? error.message : String(error) };
    }
  }
}

const keyOf = (agent: AgentId, id: AccountId) => `${agent}:${id}`;
