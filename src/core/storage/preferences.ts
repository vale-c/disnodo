import type { DatabaseSync } from 'node:sqlite';
import type { AgentId } from '@shared/agents';

/** What is remembered, by name. A value is text its reader parses and may refuse. */
export type PreferenceKey =
  | 'editor'
  | 'window'
  | 'theme'
  | 'agent'
  | 'appearance'
  | 'clone-parent'
  | 'notify'
  | 'persistent-sessions'
  | `agent-args:${AgentId}`
  | `agent-launch:${AgentId}`;

/** The user's small durable choices. */
export class Preferences {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  get(key: PreferenceKey): string | undefined {
    const value = this.#db.prepare('SELECT value FROM preferences WHERE key = ?').get(key)?.[
      'value'
    ];
    return typeof value === 'string' ? value : undefined;
  }

  set(key: PreferenceKey, value: string): void {
    this.#db
      .prepare(
        `INSERT INTO preferences (key, value) VALUES (?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
  }
}
