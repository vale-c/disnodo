import { Archive, FolderPlus, Plus, Search, Settings, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { needKinds, type Need } from '@shared/attention';
import type { SlotNumber } from '@shared/keymap';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type {
  ChangeSummary,
  ProjectInfo,
  PullRequestInfo,
  WorkspaceId,
  WorkspaceInfo,
} from '@shared/workspace';
import { shortcutLabel, slotAriaShortcut } from '../platform';
import { sessionLine } from '../terminal/session-state';
import { Glyph } from '../ui/Glyph';
import { IconButton } from '../ui/IconButton';
import { RenameField } from '../ui/RenameField';
import { RowMenu, type RowAction } from '../ui/RowMenu';
import type { WorkspaceAction } from '../workspace/actions';
import type { Selection } from '../workspace/selection';
import { slotOf, slotOrder } from '../workspace/slots';
import { needMarks, topNeed, type WorkspaceRow } from '../workspace/workspace-row';
import { splitAttempt } from '../workspace/attempts';
import styles from './Sidebar.module.css';
import type { RenameEnding, RenameTarget } from './useRename';
import type { MenuEnding, RowMenus } from './useRowMenu';

interface SidebarProps {
  readonly projects: readonly ProjectInfo[];
  readonly workspaces: readonly WorkspaceInfo[];
  readonly sessions: readonly TerminalSessionInfo[];
  readonly rows: ReadonlyMap<WorkspaceId, WorkspaceRow>;
  /** Changed files and lines against the base branch, by workspace. */
  readonly changes: Partial<Record<WorkspaceId, ChangeSummary>>;
  readonly pullRequests: Partial<Record<WorkspaceId, PullRequestInfo>>;
  /** The keys of the needs the developer has seen; a session's line leaves them out. */
  readonly seen: ReadonlySet<string>;
  readonly selection: Selection | undefined;
  readonly activeSessionId: TerminalSessionId | undefined;
  /** Sessions that show in a dock's Terminal tab rather than the centre. */
  readonly dockedSessionIds: ReadonlySet<TerminalSessionId>;
  readonly onSelectWorkspace: (id: WorkspaceId) => void;
  readonly onSelectSession: (id: TerminalSessionId) => void;
  /** What can be done to each object. A row's menu lists all of it, and its buttons run entries of it. */
  readonly actions: RowActions;
  readonly menus: RowMenus;
  readonly rename: RowRename;
  readonly onAddProject: () => void;
  readonly onOpenPalette: () => void;
  readonly onOpenSettings: () => void;
}

export interface RowActions {
  readonly project: (project: ProjectInfo) => readonly RowAction<'new-workspace' | 'forget'>[];
  readonly workspace: (workspace: WorkspaceInfo) => readonly RowAction<WorkspaceAction>[];
  readonly session: (
    session: TerminalSessionInfo,
  ) => readonly RowAction<'rename' | 'followUp' | 'handoff' | 'close'>[];
}

/** The name being edited in its row, and what the field there reports. */
export interface RowRename {
  readonly target: RenameTarget | undefined;
  /** Takes the text as the name. False when it is refused and the reason has been said. */
  readonly commit: (text: string) => boolean;
  readonly end: (ending: RenameEnding, of: RenameTarget) => void;
}

/** The field that stands where the row's name is read, while that name is edited. */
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

/** The entry a row's own button runs, when the object offers it now. */
function pick<Id extends string>(actions: readonly RowAction<Id>[], id: Id) {
  return actions.find((action) => action.id === id);
}

/** The menu state of the row called `row`. */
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

/**
 * Projects, their workspaces, and the sessions of the selected workspace.
 * The tree keeps the order work was created in, so nothing moves on its own.
 */
export function Sidebar(props: SidebarProps) {
  const { projects, workspaces, rows, selection, onAddProject, onOpenPalette } = props;
  const paletteShortcut = shortcutLabel('palette.toggle');
  const order = slotOrder(projects, workspaces);

  return (
    <aside className={`${styles.sidebar} panel-card`}>
      <header className={styles.header}>
        <h2 className={styles.headerTitle}>Projects</h2>
        <IconButton label="Add project" onClick={onAddProject}>
          <FolderPlus />
        </IconButton>
      </header>

      <nav className={styles.tree} aria-label="Workspaces">
        {projects.map((project) => {
          const own = workspaces.filter((workspace) => workspace.projectId === project.id);
          const active = order.filter((workspace) => workspace.projectId === project.id);
          const archived = own.filter((workspace) => workspace.archived);
          const drafting = selection?.kind === 'new' && selection.projectId === project.id;
          const actions = props.actions.project(project);
          const add = pick(actions, 'new-workspace');
          return (
            <section key={project.id} className={styles.project} aria-label={project.name}>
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
                    shortcut={shortcutLabel('workspace.new')}
                    onClick={add.run}
                  >
                    <Plus />
                  </IconButton>
                )}
              </RowMenu>
              <ul className={styles.list}>
                {active.map((workspace) => {
                  const row = rows.get(workspace.id);
                  return (
                    row && (
                      <WorkspaceItem
                        key={workspace.id}
                        workspace={workspace}
                        row={row}
                        slot={slotOf(order, workspace.id)}
                        {...props}
                      />
                    )
                  );
                })}
                {drafting && (
                  <li className={styles.item} data-active>
                    <span className={styles.itemButton} data-draft data-rows="one">
                      <span className={styles.lead}>
                        <Glyph state="unknown" />
                      </span>
                      <span className={styles.itemTitle}>New task</span>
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
                    {archived.map((workspace) => {
                      const row = rows.get(workspace.id);
                      return (
                        row && (
                          <WorkspaceItem
                            key={workspace.id}
                            workspace={workspace}
                            row={row}
                            slot={undefined}
                            {...props}
                          />
                        )
                      );
                    })}
                  </ul>
                </details>
              )}
            </section>
          );
        })}
      </nav>

      <footer className={styles.footer}>
        <IconButton label="Commands" shortcut={paletteShortcut} onClick={onOpenPalette}>
          <Search />
        </IconButton>
        <IconButton
          label="Settings"
          shortcut={shortcutLabel('settings.open')}
          onClick={props.onOpenSettings}
        >
          <Settings />
        </IconButton>
      </footer>
    </aside>
  );
}

const maxMarks = 3;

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
  const selected = selection?.kind === 'workspace' && selection.id === workspace.id;
  const actions = props.actions.workspace(workspace);
  const archive = pick(actions, 'archive');
  const needs = row.kind === 'usable' ? row.needs : [];
  const [top] = needs;
  const field = renameField(props, { kind: 'workspace', id: workspace.id }, workspace.name);
  const content = (
    <WorkspaceRowContent
      title={field ?? <WorkspaceName name={workspace.name} />}
      row={row}
      needs={needs}
      change={props.changes[workspace.id]}
      pullRequest={props.pullRequests[workspace.id]}
    />
  );
  const rowState = {
    'data-archived': workspace.archived || undefined,
    'data-needs': row.kind === 'usable' ? (top ? topNeed(top).level : 'none') : undefined,
    'data-rows': hasDetail(row, needs) ? 'two' : 'one',
    'data-slot': slot,
  };

  return (
    <li>
      <RowMenu
        label={`Actions for ${workspace.name}`}
        actions={actions}
        {...menuOf(props, `workspace:${workspace.id}`)}
        row={
          <div
            className={styles.item}
            data-row
            data-active={(selected && own.length === 0) || undefined}
          />
        }
      >
        {field ? (
          // A text field cannot sit inside a button, so the row is not one while its name is edited.
          <div className={styles.itemButton} {...rowState}>
            {content}
          </div>
        ) : (
          <button
            type="button"
            className={styles.itemButton}
            aria-current={selected ? 'true' : undefined}
            {...rowState}
            aria-keyshortcuts={slot && slotAriaShortcut(slot)}
            title={workspace.displayPath}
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
      {selected && own.length > 0 && (
        <ul className={styles.sessions} aria-label={`${workspace.name} sessions`}>
          {own.map((session) => {
            const line = sessionLine(session, seen);
            const active = session.id === activeSessionId;
            const status = line.text === 'running' ? undefined : line.text;
            const where = props.dockedSessionIds.has(session.id) ? 'in dock' : undefined;
            const note = [status, where].filter(Boolean).join(' · ');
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
                {note && <span className={styles.itemStatus}>{note}</span>}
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

function WorkspaceRowContent({
  title,
  row,
  needs,
  change,
  pullRequest,
}: {
  readonly change?: ChangeSummary | undefined;
  readonly pullRequest?: PullRequestInfo | undefined;
  /** The workspace's name, or the field it is edited in. */
  readonly title: ReactNode;
  readonly row: WorkspaceRow;
  readonly needs: readonly Need[];
}) {
  switch (row.kind) {
    case 'archived':
      return (
        <>
          <span className={styles.lead}>
            <Glyph state="idle" label="archived" />
          </span>
          {title}
        </>
      );
    case 'unavailable':
      return (
        <>
          <span className={styles.lead}>
            <Glyph state="unknown" label={row.text || 'not checked'} />
          </span>
          {title}
          {row.text && (
            <span className={styles.detail}>
              <span className={styles.fact}>{row.text}</span>
            </span>
          )}
        </>
      );
    case 'usable': {
      const [top, ...others] = needs;
      return (
        <>
          <span className={styles.lead}>
            <Glyph state={row.lead.glyph} label={row.lead.label} />
          </span>
          {title}
          <span className={styles.meta}>
            {top && <NeedMarks needs={needs} />}
            {change && change.fileCount > 0 && (
              <span
                className={styles.changes}
                title={`${change.fileCount} ${change.fileCount === 1 ? 'file' : 'files'} changed`}
              >
                {change.additions > 0 && <span data-kind="added">+{change.additions}</span>}
                {change.deletions > 0 && <span data-kind="deleted">−{change.deletions}</span>}
                {change.additions === 0 && change.deletions === 0 && `${change.fileCount}f`}
              </span>
            )}
            {pullRequest && <PullRequestMark pr={pullRequest} />}
          </span>
          {hasDetail(row, needs) && (
            <span className={styles.detail}>
              {top ? (
                <TopNeed need={top} />
              ) : (
                <span className={styles.fact} data-source={row.activity.source}>
                  {row.activity.text}
                </span>
              )}
              {(others.length > 0 || row.serviceText) && (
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
              )}
            </span>
          )}
        </>
      );
    }
  }
}

/** Whether the row has a second line to show: what it needs, what it is doing, its service. */
function hasDetail(row: WorkspaceRow, needs: readonly Need[]): boolean {
  switch (row.kind) {
    case 'archived':
      return false;
    case 'unavailable':
      return row.text !== '';
    case 'usable':
      return needs.length > 0 || row.activity.text !== '' || row.serviceText !== '';
  }
}

function NeedMarks({ needs }: { readonly needs: readonly Need[] }) {
  const { glyphs, label } = needMarks(needs, maxMarks);
  return (
    <span className={styles.marks} role="img" aria-label={label}>
      {glyphs.map((state, index) => (
        <Glyph key={index} state={state} />
      ))}
    </span>
  );
}

function TopNeed({ need }: { readonly need: Need }) {
  const { level, source, word, fact } = topNeed(need);
  return (
    <>
      <b className={styles.word} data-level={level}>
        {word}
      </b>{' '}
      <span className={styles.fact} data-source={source}>
        {fact}
      </span>
    </>
  );
}

/** Each stage has a mark besides its colour. */
const stageMarks = {
  open: '',
  pending: ' …',
  blocked: ' ✕',
  ready: ' ✓',
  merged: ' merged',
  closed: ' closed',
} as const;

/** The branch's pull request as a number whose colour and mark say where it stands. */
function PullRequestMark({ pr }: { readonly pr: PullRequestInfo }) {
  const stage =
    pr.state !== 'open'
      ? pr.state
      : pr.checks === 'failing' || pr.review === 'changes requested'
        ? 'blocked'
        : pr.checks === 'pending'
          ? 'pending'
          : pr.review === 'approved' && pr.checks !== 'none'
            ? 'ready'
            : 'open';
  const facts = [
    pr.draft ? 'draft' : pr.state,
    pr.state === 'open' && pr.checks !== 'none' ? `checks ${pr.checks}` : null,
    pr.state === 'open' ? pr.review : null,
  ].filter(Boolean);
  return (
    <span
      className={styles.pullRequest}
      data-stage={stage}
      title={`#${pr.number}: ${facts.join(', ')}`}
    >
      #{pr.number}
      {stageMarks[stage]}
    </span>
  );
}

/** A workspace's name. An attempt's agent stays whole while its task gives way. */
function WorkspaceName({ name }: { readonly name: string }) {
  const attempt = splitAttempt(name);
  if (!attempt) return <span className={styles.itemTitle}>{name}</span>;
  return (
    <span className={`${styles.itemTitle} ${styles.attempt}`}>
      <span>{attempt.task}</span>
      <span>{attempt.agent}</span>
    </span>
  );
}
