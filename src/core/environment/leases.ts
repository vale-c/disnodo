import type { DatabaseSync } from 'node:sqlite';
import { busyPorts } from './ports';

export interface PortLease {
  readonly workspaceId: string;
  /** Contiguous ports reserved for this workspace, lowest first. */
  readonly ports: readonly number[];
}

export interface LeaseOptions {
  readonly firstPort?: number;
  readonly blockSize?: number;
  readonly blockCount?: number;
  /** The ports of a block that are in use; replaceable in tests. */
  readonly busyPorts?: (ports: readonly number[]) => Promise<number[]>;
}

/**
 * Persistent, nonoverlapping port blocks, one per workspace. Blocks have a
 * fixed size and are stored by index under a UNIQUE constraint, so two
 * leases can never overlap however allocations interleave.
 */
export class PortLeases {
  readonly #db: DatabaseSync;
  readonly #firstPort: number;
  readonly #blockSize: number;
  readonly #blockCount: number;
  #allocating: Promise<unknown> = Promise.resolve();
  readonly #busyPorts: (ports: readonly number[]) => Promise<number[]>;

  constructor(db: DatabaseSync, options: LeaseOptions = {}) {
    this.#db = db;
    // 20000–21999 by default. Systems hand ports to outbound connections from
    // an ephemeral range: 32768–60999 on Linux, 49152–65535 on macOS and
    // Windows. A port there can be taken at any moment, so a lease inside it
    // would look busy with nothing listening. The range also stays clear of
    // common development ports (3000–9999, 24678 for Vite, 27017 for MongoDB).
    this.#firstPort = options.firstPort ?? 20_000;
    this.#blockSize = options.blockSize ?? 10;
    this.#blockCount = options.blockCount ?? 200;
    this.#busyPorts = options.busyPorts ?? busyPorts;
  }

  get(workspaceId: string): PortLease | undefined {
    const row = this.#db
      .prepare('SELECT block FROM port_leases WHERE workspace_id = ?')
      .get(workspaceId);
    return row ? this.#lease(workspaceId, Number(row['block'])) : undefined;
  }

  list(): PortLease[] {
    return this.#db
      .prepare('SELECT workspace_id, block FROM port_leases ORDER BY block')
      .all()
      .map((row) => this.#lease(String(row['workspace_id']), Number(row['block'])));
  }

  /**
   * The workspace's lease, allocating the lowest free block if it has none.
   * Blocks with any port in use are skipped. Probing briefly binds each port,
   * so allocations in one process run one at a time; across processes, the
   * unique block constraint decides each claim.
   */
  allocate(workspaceId: string): Promise<PortLease> {
    const lease = this.#allocating.then(() => this.#allocate(workspaceId));
    this.#allocating = lease.catch(() => undefined);
    return lease;
  }

  async #allocate(workspaceId: string): Promise<PortLease> {
    const claim = this.#db.prepare(
      'INSERT INTO port_leases (workspace_id, block, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
    );
    const taken = this.#db.prepare('SELECT 1 FROM port_leases WHERE block = ?');
    for (let block = 0; block < this.#blockCount; block++) {
      const existing = this.get(workspaceId);
      if (existing) return existing;
      if (taken.get(block)) continue;
      if ((await this.#busyPorts(this.#ports(block))).length > 0) continue;
      if (claim.run(workspaceId, block, Date.now()).changes === 1) {
        return this.#lease(workspaceId, block);
      }
    }
    const existing = this.get(workspaceId);
    if (existing) return existing;
    throw new Error(`No free block of ${this.#blockSize} ports from ${this.#firstPort}`);
  }

  release(workspaceId: string): void {
    this.#db.prepare('DELETE FROM port_leases WHERE workspace_id = ?').run(workspaceId);
  }

  /** Releases leases held by workspaces that no longer exist; returns their IDs. */
  reconcile(liveWorkspaceIds: ReadonlySet<string>): string[] {
    const stale = this.list()
      .map((lease) => lease.workspaceId)
      .filter((id) => !liveWorkspaceIds.has(id));
    for (const id of stale) this.release(id);
    return stale;
  }

  #ports(block: number): number[] {
    const first = this.#firstPort + block * this.#blockSize;
    return Array.from({ length: this.#blockSize }, (_, offset) => first + offset);
  }

  #lease(workspaceId: string, block: number): PortLease {
    return { workspaceId, ports: this.#ports(block) };
  }
}
