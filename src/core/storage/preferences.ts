import type { DatabaseSync } from 'node:sqlite';
import type { AgentId } from '@shared/agents';

export type PreferenceKey =
  | 'editor'
  | 'window'
  | 'theme'
  | 'agent'
  | 'appearance'
  | 'clone-parent'
  | 'notify'
  | `agent-account:${AgentId}`
  | `agent-args:${AgentId}`
  | `agent-launch:${AgentId}`;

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

  completionAudio(): ArrayBuffer | null {
    const bytes = this.#db
      .prepare("SELECT value FROM preferences WHERE key = 'completion-audio'")
      .get()?.['value'];
    return bytes instanceof Uint8Array ? Uint8Array.from(bytes).buffer : null;
  }

  /** Keep the single app-owned copy and its selection in the same commit. */
  setCompletionAudio(notify: string, bytes: ArrayBuffer | null): void {
    this.#db
      .prepare(
        `INSERT INTO preferences (key, value) VALUES ('notify', ?), ('completion-audio', ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      )
      .run(notify, bytes === null ? '' : new Uint8Array(bytes));
  }
}
