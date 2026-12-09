import { useEffect, useState } from 'react';
import type { TerminalServer } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { Glyph } from '../ui/Glyph';
import styles from './TerminalServers.module.css';

/** How often the list is read again while it shows: a dev server takes a moment to listen. */
const pollMs = 2_000;

/** The local servers the workspace's terminals started, read again while they are wanted. */
export function useTerminalServers(workspaceId: WorkspaceId, wanted: boolean): TerminalServer[] {
  const [servers, setServers] = useState<TerminalServer[]>([]);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const read = async () => {
      const found = await window.disnodo.terminal.servers(workspaceId).catch(() => []);
      if (live) setServers(found);
    };
    void read();
    const timer = setInterval(() => void read(), pollMs);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [workspaceId, wanted]);
  return wanted ? servers : [];
}

interface TerminalServersProps {
  readonly servers: readonly TerminalServer[];
  readonly onOpen: (address: string) => void;
}

/**
 * Servers the developer or an agent started by hand in this workspace's terminals, ready to open
 * in the browser. Only this workspace's own processes are listed, never another program's.
 */
export function TerminalServers({ servers, onOpen }: TerminalServersProps) {
  if (servers.length === 0) return null;
  return (
    <section className={styles.servers} aria-label="Servers in this workspace">
      <p className={styles.label}>Started in this workspace’s terminals</p>
      <ul className={styles.list}>
        {servers.map((server) => {
          const address = `localhost:${server.port}`;
          return (
            <li key={`${server.sessionId}:${server.port}`}>
              <button
                type="button"
                className={styles.item}
                onClick={() => {
                  onOpen(address);
                }}
              >
                <Glyph state="live" />
                <span className={styles.address}>{address}</span>
                <span className={styles.source}>{server.title}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
