import { Archive, FolderPlus, Plus, X } from 'lucide-react';
import { needKinds, type Need } from '@shared/attention';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type { ProjectId, ProjectInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { shortcutLabel } from '../platform';
import { needGlyphs, sessionLine } from '../terminal/session-state';
import { Glyph } from '../ui/Glyph';
import { IconButton } from '../ui/IconButton';
import { Kbd } from '../ui/Kbd';
import type { Selection } from '../workspace/selection';
import { workspaceRow, type WorkspaceRow } from '../workspace/workspace-row';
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

/** Marks for the most pressing needs. The words behind them are on the row. */
const maxMarks = 3;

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
  const row = workspaceRow(workspace, own);
  const archivable = !workspace.archived && workspace.checkout.kind === 'ready';

  return (
    <li>
      <div className={styles.item} data-active={(selected && own.length === 0) || undefined}>
        <button
          type="button"
          className={styles.itemButton}
          aria-current={selected ? 'true' : undefined}
          data-archived={workspace.archived || undefined}
          data-needs={
            row.kind === 'usable'
              ? row.needs[0]
                ? needKinds[row.needs[0].kind].level
                : 'none'
              : undefined
          }
          data-rows="two"
          title={workspace.displayPath}
          onClick={() => {
            onSelectWorkspace(workspace.id);
          }}
        >
          <WorkspaceRowContent name={workspace.name} row={row} />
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
            const line = sessionLine(session);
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
                  <Glyph state={line.glyph} label={line.text} />
                  <span className={styles.itemTitle}>{session.title}</span>
                  {line.text !== 'running' && (
                    <span className={styles.itemStatus}>{line.text}</span>
                  )}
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

/**
 * A workspace has two lines in fixed places, whatever its state, usable or
 * not: what runs, the name and the need marks, then the top need in words,
 * the other needs and the service.
 */
function WorkspaceRowContent({ name, row }: { readonly name: string; readonly row: WorkspaceRow }) {
  switch (row.kind) {
    case 'archived':
      return (
        <>
          <span className={styles.lead}>
            <Glyph state="idle" label="archived" />
          </span>
          <span className={styles.itemTitle}>{name}</span>
        </>
      );
    case 'unavailable':
      return (
        <>
          <span className={styles.lead}>
            <Glyph state="unknown" label={row.text || 'not checked'} />
          </span>
          <span className={styles.itemTitle}>{name}</span>
          {row.text && (
            <span className={styles.detail}>
              <span className={styles.fact}>{row.text}</span>
            </span>
          )}
        </>
      );
    case 'usable': {
      const [top, ...others] = row.needs;
      return (
        <>
          <span className={styles.lead}>
            <Glyph state={row.lead.glyph} label={row.lead.label} />
          </span>
          <span className={styles.itemTitle}>{name}</span>
          {top && <NeedMarks needs={row.needs} />}
          <span className={styles.detail}>
            {top ? (
              <TopNeed need={top} />
            ) : (
              <span className={styles.fact} data-source={row.activity.source}>
                {row.activity.text}
              </span>
            )}
            <span className={styles.tail}>
              {others.length > 0 && (
                <span className={styles.others}>
                  {others[0] && others.length === 1
                    ? `+${needKinds[others[0].kind].word}`
                    : `+${others.length}`}
                </span>
              )}
              {row.serviceText && <span className={styles.service}>{row.serviceText}</span>}
            </span>
          </span>
        </>
      );
    }
  }
}

function NeedMarks({ needs }: { readonly needs: readonly Need[] }) {
  const marked = needs.slice(0, maxMarks);
  const words = marked.map((need) => needKinds[need.kind].word).join(', ');
  const more = needs.length - marked.length;
  return (
    <span
      className={styles.marks}
      role="img"
      aria-label={more > 0 ? `${words} and ${more} more` : words}
    >
      {marked.map((need, index) => (
        <Glyph key={index} state={needGlyphs[needKinds[need.kind].level]} />
      ))}
    </span>
  );
}

function TopNeed({ need }: { readonly need: Need }) {
  const { level, source, word } = needKinds[need.kind];
  return (
    <>
      <b className={styles.word} data-level={level}>
        {word}
      </b>{' '}
      <span className={styles.fact} data-source={source}>
        {need.fact}
      </span>
    </>
  );
}
