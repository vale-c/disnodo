import { Archive, FolderPlus, Plus, X } from 'lucide-react';
import { slotCommand, type SlotNumber } from '@shared/keymap';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type {
  ChangeSummary,
  ProjectInfo,
  PullRequestInfo,
  WorkspaceId,
  WorkspaceInfo,
} from '@shared/workspace';
import { ariaShortcut, shortcutLabel } from '../platform';
import { sessionLine } from '../terminal/session-state';
import { Button } from '../ui/Button';
import { Glyph } from '../ui/Glyph';
import { IconButton } from '../ui/IconButton';
import { RenameField } from '../ui/RenameField';
import { RowMenu, type RowAction } from '../ui/RowMenu';
import type { SessionAction, WorkspaceActionId } from '../workspace/actions';
import type { Selection } from '../workspace/selection';
import { slotOf, slotOrder } from '../workspace/slots';
import { topNeed, type WorkspaceRow } from '../workspace/workspace-row';
import styles from './Sidebar.module.css';
import { WorkspaceRowContent } from './WorkspaceRowContent';
import { PaletteButton } from './PaletteButton';
import { SidebarFooter } from './SidebarFooter';
import type { RenameEnding, RenameTarget } from './useRename';
import type { MenuEnding, RowMenus } from './useRowMenu';

interface SidebarProps {
  readonly projects: readonly ProjectInfo[];
  readonly workspaces: readonly WorkspaceInfo[];
  readonly sessions: readonly TerminalSessionInfo[];
  readonly rows: ReadonlyMap<WorkspaceId, WorkspaceRow>;
  readonly changes: Partial<Record<WorkspaceId, ChangeSummary>>;
  readonly pullRequests: Partial<Record<WorkspaceId, PullRequestInfo>>;
  readonly seen: ReadonlySet<string>;
  readonly selection: Selection | undefined;
  readonly activeSessionId: TerminalSessionId | undefined;
  readonly onSelectWorkspace: (id: WorkspaceId) => void;
  readonly onSelectSession: (id: TerminalSessionId) => void;
  readonly actions: RowActions;
  readonly menus: RowMenus;
  readonly rename: RowRename;
  readonly onNewTask: () => void;
  readonly onAddProject: () => void;
  readonly onOpenPalette: () => void;
  readonly onOpenSettings: () => void;
  readonly onOpenUsage: () => void;
}

export interface RowActions {
  readonly project: (project: ProjectInfo) => readonly RowAction<'new-workspace' | 'forget'>[];
  readonly workspace: (workspace: WorkspaceInfo) => readonly RowAction<WorkspaceActionId>[];
  readonly session: (session: TerminalSessionInfo) => readonly RowAction<SessionAction>[];
}

export interface RowRename {
  readonly target: RenameTarget | undefined;
  readonly commit: (text: string) => boolean;
  readonly end: (ending: RenameEnding, of: RenameTarget) => void;
}

function renameField({ rename }: SidebarProps, target: RenameTarget, name: string) {
  const edited = rename.target;
  if (edited?.kind !== target.kind || edited.id !== target.id) return undefined;
  return (
    <RenameField
      className={styles.itemTitle}
      label={`Name of ${name}`}
      name={name}
      placeholder={target.kind === 'session' ? 'Title from the program' : undefined}
      onCommit={rename.commit}
      onEnd={(ending) => {
        rename.end(ending, target);
      }}
    />
  );
}

function pick<Id extends string>(actions: readonly RowAction<Id>[], id: Id) {
  return actions.find((action) => action.id === id);
}

function menuOf({ menus }: SidebarProps, row: string) {
  return {
    open: menus.row === row,
    onOpen: (caret: Element | null) => {
      menus.opened(row, caret);
    },
    onClose: (ending: MenuEnding) => {
      menus.closed(row, ending);
    },
  };
}

export function Sidebar(props: SidebarProps) {
  const { projects, workspaces, rows, onAddProject, onOpenPalette } = props;
  const order = slotOrder(projects, workspaces);
  const item = (workspace: WorkspaceInfo, slot: SlotNumber | undefined) => {
    const row = rows.get(workspace.id);
    return (
      row && (
        <WorkspaceItem key={workspace.id} workspace={workspace} row={row} slot={slot} {...props} />
      )
    );
  };

  return (
    <aside className={`${styles.sidebar} panel-card`}>
      <header className={styles.header}>
        <Button variant="quiet" className={styles.newTask} onClick={props.onNewTask}>
          <Plus /> New task
        </Button>
        <IconButton label="Add project" onClick={onAddProject}>
          <FolderPlus />
        </IconButton>
      </header>
      <PaletteButton className={styles.search} onClick={onOpenPalette} />

      <nav className={styles.tree} aria-label="Tasks">
        {[...projects, null].map((project) => {
          const projectId = project?.id ?? null;
          const active = order.filter((workspace) => workspace.projectId === projectId);
          const archived = workspaces.filter(
            (workspace) => workspace.projectId === projectId && workspace.archived,
          );
          if (!project && active.length === 0 && archived.length === 0) return null;
          const actions = project ? props.actions.project(project) : [];
          const add = pick(actions, 'new-workspace');
          return (
            <section
              key={projectId ?? 'none'}
              className={styles.project}
              aria-label={project?.name ?? 'No project'}
            >
              {project ? (
                <RowMenu
                  label={`Actions for ${project.name}`}
                  actions={actions}
                  {...menuOf(props, `project:${project.id}`)}
                  row={<div className={styles.projectRow} />}
                >
                  <h3 className={styles.projectName} title={project.displayRoot}>
                    {project.name}
                  </h3>
                  {add && (
                    <IconButton
                      className={styles.projectAction}
                      label={`New task in ${project.name}`}
                      onClick={add.run}
                    >
                      <Plus />
                    </IconButton>
                  )}
                </RowMenu>
              ) : (
                <div className={styles.projectRow}>
                  <h3 className={styles.projectName}>No project</h3>
                </div>
              )}
              <ul className={styles.list}>
                {active.map((workspace) => item(workspace, slotOf(order, workspace.id)))}
              </ul>
              {archived.length > 0 && (
                <details className={styles.archived}>
                  <summary className={styles.archivedSummary}>
                    Archived <span className={styles.count}>{archived.length}</span>
                  </summary>
                  <ul className={styles.list}>
                    {archived.map((workspace) => item(workspace, undefined))}
                  </ul>
                </details>
              )}
            </section>
          );
        })}
      </nav>

      <SidebarFooter onOpenSettings={props.onOpenSettings} onOpenUsage={props.onOpenUsage} />
    </aside>
  );
}

function WorkspaceItem(
  props: SidebarProps & {
    readonly workspace: WorkspaceInfo;
    readonly row: WorkspaceRow;
    readonly slot: SlotNumber | undefined;
  },
) {
  const { workspace, row, slot, seen, sessions, selection, activeSessionId } = props;
  const { onSelectWorkspace, onSelectSession } = props;
  const own = sessions.filter((session) => session.workspaceId === workspace.id);
  // A task with one conversation is one row; its sessions are listed from the second on.
  const only = own.length === 1 ? own[0] : undefined;
  const listed = own.length > 1;
  const selected = selection?.kind === 'workspace' && selection.id === workspace.id;
  const actions = [
    ...props.actions.workspace(workspace),
    ...(only ? props.actions.session(only).filter(({ id }) => id !== 'rename') : []),
  ];
  const archive = pick(actions, 'archive');
  const chord = slot ? slotCommand(slot) : undefined;
  const needs = row.kind === 'usable' ? row.needs : [];
  const [top] = needs;
  const field = renameField(props, { kind: 'workspace', id: workspace.id }, workspace.name);
  const content = (
    <WorkspaceRowContent
      title={
        field ?? (
          <span className={styles.itemTitle} title={workspace.name}>
            {workspace.name}
          </span>
        )
      }
      row={row}
      needs={needs}
      agent={only?.agent}
      change={props.changes[workspace.id]}
      pullRequest={props.pullRequests[workspace.id]}
    />
  );
  const rowState = {
    'data-archived': workspace.archived || undefined,
    'data-needs': row.kind === 'usable' ? (top ? topNeed(top).level : 'none') : undefined,
    'data-task': true,
    'data-slot': slot,
  };

  return (
    <li>
      <RowMenu
        label={`Actions for ${workspace.name}`}
        actions={actions}
        {...menuOf(props, `workspace:${workspace.id}`)}
        row={
          <div className={styles.item} data-row data-active={(selected && !listed) || undefined} />
        }
      >
        {field ? (
          // An input cannot sit inside a button.
          <div className={styles.itemButton} {...rowState}>
            {content}
          </div>
        ) : (
          <button
            type="button"
            className={styles.itemButton}
            aria-current={selected ? 'true' : undefined}
            {...rowState}
            aria-keyshortcuts={chord && ariaShortcut(chord)}
            title={
              chord ? `${workspace.displayPath} (${shortcutLabel(chord)})` : workspace.displayPath
            }
            onClick={() => {
              onSelectWorkspace(workspace.id);
            }}
          >
            {content}
          </button>
        )}
        {archive && (
          <IconButton
            className={styles.hoverAction}
            label={`Archive ${workspace.name}`}
            onClick={archive.run}
          >
            <Archive />
          </IconButton>
        )}
      </RowMenu>
      {selected && listed && (
        <ul className={styles.sessions} aria-label={`${workspace.name} terminals`}>
          {own.map((session) => {
            const line = sessionLine(session, seen);
            const active = session.id === activeSessionId;
            const sessionActions = props.actions.session(session);
            const close = pick(sessionActions, 'close');
            const sessionField = renameField(
              props,
              { kind: 'session', id: session.id },
              session.title,
            );
            const sessionContent = (
              <>
                <Glyph state={line.glyph} label={line.text} />
                {sessionField ?? <span className={styles.itemTitle}>{session.title}</span>}
                {line.text !== 'running' && <span className={styles.itemStatus}>{line.text}</span>}
              </>
            );
            return (
              <RowMenu
                key={session.id}
                label={`Actions for ${session.title}`}
                actions={sessionActions}
                {...menuOf(props, `session:${session.id}`)}
                row={<li className={styles.item} data-row data-active={active || undefined} />}
              >
                {sessionField ? (
                  <div className={styles.itemButton}>{sessionContent}</div>
                ) : (
                  <button
                    type="button"
                    className={styles.itemButton}
                    aria-current={active ? 'true' : undefined}
                    onClick={() => {
                      onSelectSession(session.id);
                    }}
                  >
                    {sessionContent}
                  </button>
                )}
                {close && (
                  <IconButton
                    className={styles.itemAction}
                    label={`Close ${session.title}`}
                    onClick={close.run}
                  >
                    <X />
                  </IconButton>
                )}
              </RowMenu>
            );
          })}
        </ul>
      )}
    </li>
  );
}
