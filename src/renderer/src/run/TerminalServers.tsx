import type { TerminalServer } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import { usePolled } from '../live';
import { Glyph } from '../ui/Glyph';
import styles from './TerminalServers.module.css';

export function useTerminalServers(workspaceId: WorkspaceId, wanted: boolean): TerminalServer[] {
  const { value } = usePolled(
    wanted ? workspaceId : undefined,
    () => window.disnodo.terminal.servers(workspaceId).catch(() => []),
    2_000,
  );
  return value ?? [];
}

interface TerminalServersProps {
  readonly servers: readonly TerminalServer[];
  readonly onOpen: (address: string) => void;
}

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
