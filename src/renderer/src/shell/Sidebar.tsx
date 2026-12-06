import { Archive, FolderPlus, Plus, X } from 'lucide-react';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type { ProjectId, ProjectInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { shortcutLabel } from '../platform';
import { sessionGlyph, sessionStatusText } from '../terminal/session-state';
import { Glyph } from '../ui/Glyph';
import { IconButton } from '../ui/IconButton';
import { Kbd } from '../ui/Kbd';
import { workspaceStatus } from '../workspace/workspace-status';
import type { Selection } from '../workspace/selection';
import styles from './Sidebar.module.css';

interface SidebarProps {
  readonly projects: readonly ProjectInfo[];
  readonly workspaces: readonly WorkspaceInfo[];
  readonly sessions: readonly TerminalSessionInfo[];
  readonly selection: Selection | undefined;
  readonly activeSessionId: TerminalSessionId | undefined;
  readonly onSelectWorkspace: (id: WorkspaceId) => void;
  readonly onSelectSession: (id: TerminalSessionId) => void;
  readonly onCloseSession: (id: TerminalSessionId) => void;
  readonly onNewWorkspace: (projectId: ProjectId) => void;
  readonly onArchive: (id: WorkspaceId) => void;
  readonly onAddProject: () => void;
  readonly onOpenPalette: () => void;
}

/**
 * Projects, their workspaces, and the sessions of the selected workspace.
 * The tree keeps the order work was created in, so nothing moves on its own.
 */
export function Sidebar(props: SidebarProps) {
  const { projects, workspaces, selection, onAddProject, onOpenPalette } = props;
  const paletteShortcut = shortcutLabel('palette.toggle');

  return (
    <aside className={styles.sidebar}>
      <header className={styles.header}>
        <h2 className={styles.headerTitle}>Projects</h2>
        <IconButton label="Add project" onClick={onAddProject}>
          <FolderPlus />
        </IconButton>
      </header>

      <nav className={styles.tree} aria-label="Workspaces">
        {projects.map((project) => {
          const own = workspaces.filter((workspace) => workspace.projectId === project.id);
          const active = own.filter((workspace) => !workspace.archived);
          const archived = own.filter((workspace) => workspace.archived);
          const drafting = selection?.kind === 'new' && selection.projectId === project.id;
          return (
            <section key={project.id} className={styles.project} aria-label={project.name}>
              <div className={styles.projectRow}>
                <h3 className={styles.projectName} title={project.displayRoot}>
                  {project.name}
                </h3>
                <IconButton
                  className={styles.projectAction}
                  label={`New workspace in ${project.name}`}
                  shortcut={shortcutLabel('workspace.new')}
                  onClick={() => {
                    props.onNewWorkspace(project.id);
                  }}
                >
                  <Plus />
                </IconButton>
              </div>
              <ul className={styles.list}>
                {active.map((workspace) => (
                  <WorkspaceItem key={workspace.id} workspace={workspace} {...props} />
                ))}
                {drafting && (
                  <li className={styles.item} data-active>
                    <span className={styles.itemButton} data-draft>
                      <Glyph state="unknown" />
                      <span className={styles.itemTitle}>New workspace</span>
                    </span>
                  </li>
                )}
              </ul>
              {archived.length > 0 && (
                <details className={styles.archived}>
                  <summary className={styles.archivedSummary}>
                    Archived <span className={styles.count}>{archived.length}</span>
                  </summary>
                  <ul className={styles.list}>
                    {archived.map((workspace) => (
                      <WorkspaceItem key={workspace.id} workspace={workspace} {...props} />
                    ))}
                  </ul>
                </details>
              )}
            </section>
          );
        })}
      </nav>

      <footer className={styles.footer}>
        <button type="button" className={styles.paletteHint} onClick={onOpenPalette}>
          <span>Commands</span>
          {paletteShortcut && <Kbd>{paletteShortcut}</Kbd>}
        </button>
      </footer>
    </aside>
  );
}

function WorkspaceItem({
  workspace,
  sessions,
  selection,
  activeSessionId,
  onSelectWorkspace,
  onSelectSession,
  onCloseSession,
  onArchive,
}: SidebarProps & { readonly workspace: WorkspaceInfo }) {
  const own = sessions.filter((session) => session.workspaceId === workspace.id);
  const selected = selection?.kind === 'workspace' && selection.id === workspace.id;
  const status = workspaceStatus(workspace, own);
  const archivable = !workspace.archived && workspace.checkout.kind === 'ready';

  return (
    <li>
      <div className={styles.item} data-active={(selected && own.length === 0) || undefined}>
        <button
          type="button"
          className={styles.itemButton}
          aria-current={selected ? 'true' : undefined}
          data-archived={workspace.archived || undefined}
          title={workspace.displayPath}
          onClick={() => {
            onSelectWorkspace(workspace.id);
          }}
        >
          <Glyph state={status.glyph} label={status.text || 'not running'} />
          <span className={styles.itemTitle}>{workspace.name}</span>
          {status.text && <span className={styles.itemStatus}>{status.text}</span>}
        </button>
        {archivable && (
          <IconButton
            className={styles.hoverAction}
            label={`Archive ${workspace.name}`}
            onClick={() => {
              onArchive(workspace.id);
            }}
          >
            <Archive />
          </IconButton>
        )}
      </div>
      {selected && own.length > 0 && (
        <ul className={styles.sessions} aria-label={`${workspace.name} sessions`}>
          {own.map((session) => {
            const text = sessionStatusText(session);
            const active = session.id === activeSessionId;
            return (
              <li key={session.id} className={styles.item} data-active={active || undefined}>
                <button
                  type="button"
                  className={styles.itemButton}
                  aria-current={active ? 'true' : undefined}
                  onClick={() => {
                    onSelectSession(session.id);
                  }}
                >
                  <Glyph state={sessionGlyph(session)} label={text} />
                  <span className={styles.itemTitle}>{session.title}</span>
                  {text !== 'running' && <span className={styles.itemStatus}>{text}</span>}
                </button>
                <IconButton
                  className={styles.itemAction}
                  label={`Close ${session.title}`}
                  onClick={() => {
                    onCloseSession(session.id);
                  }}
                >
                  <X />
                </IconButton>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}
