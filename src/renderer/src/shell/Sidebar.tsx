import { Archive, FolderPlus, Plus, X } from 'lucide-react';
import { needKinds, type Need } from '@shared/attention';
import type { SlotNumber } from '@shared/keymap';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type { ProjectInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { shortcutLabel, slotAriaShortcut } from '../platform';
import { sessionLine } from '../terminal/session-state';
import { Glyph } from '../ui/Glyph';
import { IconButton } from '../ui/IconButton';
import { Kbd } from '../ui/Kbd';
import { RowMenu, type RowAction } from '../ui/RowMenu';
import type { WorkspaceAction } from '../workspace/actions';
import type { Selection } from '../workspace/selection';
import { slotOf, slotOrder } from '../workspace/slots';
import { deferredLast, needMarks, topNeed, type WorkspaceRow } from '../workspace/workspace-row';
import styles from './Sidebar.module.css';
import type { MenuEnding, RowMenus } from './useRowMenu';

interface SidebarProps {
  readonly projects: readonly ProjectInfo[];
  readonly workspaces: readonly WorkspaceInfo[];
  readonly sessions: readonly TerminalSessionInfo[];
  readonly rows: ReadonlyMap<WorkspaceId, WorkspaceRow>;
  /** The keys of the requests put off; a row prints them after the others, as later. */
  readonly deferred: ReadonlySet<string>;
  readonly headId: WorkspaceId | undefined;
  readonly selection: Selection | undefined;
  readonly activeSessionId: TerminalSessionId | undefined;
  readonly onSelectWorkspace: (id: WorkspaceId) => void;
  readonly onSelectSession: (id: TerminalSessionId) => void;
  /** What can be done to each object. A row's menu lists all of it, and its buttons run entries of it. */
  readonly actions: RowActions;
  readonly menus: RowMenus;
  readonly onAddProject: () => void;
  readonly onOpenPalette: () => void;
}

export interface RowActions {
  readonly project: (project: ProjectInfo) => readonly RowAction<'new-workspace'>[];
  readonly workspace: (workspace: WorkspaceInfo) => readonly RowAction<WorkspaceAction>[];
  readonly session: (session: TerminalSessionInfo) => readonly RowAction<'close'>[];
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
  const { projects, workspaces, rows, headId, selection, onAddProject, onOpenPalette } = props;
  const paletteShortcut = shortcutLabel('palette.toggle');
  const order = slotOrder(projects, workspaces);

  return (
    <aside className={styles.sidebar} data-surface="rail">
      <header className={styles.header}>
        <h2 className={styles.headerTitle} data-voice="label">
          Projects
        </h2>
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
                <h3 className={styles.projectName} data-voice="label" title={project.displayRoot}>
                  {project.name}
                </h3>
                {add && (
                  <IconButton
                    className={styles.projectAction}
                    label={`New workspace in ${project.name}`}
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
                        head={workspace.id === headId}
                        slot={slotOf(order, workspace.id)}
                        {...props}
                      />
                    )
                  );
                })}
                {drafting && (
                  <li className={styles.item} data-active>
                    <span className={styles.itemButton} data-draft data-rows="two">
                      <span className={styles.lead}>
                        <Glyph state="unknown" />
                      </span>
                      <span className={styles.itemTitle} data-voice="name">
                        New workspace
                      </span>
                    </span>
                  </li>
                )}
              </ul>
              {archived.length > 0 && (
                <details className={styles.archived}>
                  <summary className={styles.archivedSummary} data-voice="label">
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
                            head={false}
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
        <button type="button" className={styles.paletteHint} onClick={onOpenPalette}>
          <span data-voice="detail">Commands</span>
          {paletteShortcut && <Kbd>{paletteShortcut}</Kbd>}
        </button>
      </footer>
    </aside>
  );
}

const maxMarks = 3;

function WorkspaceItem(
  props: SidebarProps & {
    readonly workspace: WorkspaceInfo;
    readonly row: WorkspaceRow;
    readonly head: boolean;
    readonly slot: SlotNumber | undefined;
  },
) {
  const { workspace, row, head, slot, deferred, sessions, selection, activeSessionId } = props;
  const { onSelectWorkspace, onSelectSession } = props;
  const own = sessions.filter((session) => session.workspaceId === workspace.id);
  const selected = selection?.kind === 'workspace' && selection.id === workspace.id;
  const actions = props.actions.workspace(workspace);
  const archive = pick(actions, 'archive');
  const needs = row.kind === 'usable' ? deferredLast(row.needs, deferred) : [];
  const [top] = needs;

  return (
    <li>
      <RowMenu
        label={`Actions for ${workspace.name}`}
        actions={actions}
        {...menuOf(props, `workspace:${workspace.id}`)}
        row={
          <div className={styles.item} data-active={(selected && own.length === 0) || undefined} />
        }
      >
        <button
          type="button"
          className={styles.itemButton}
          aria-current={selected ? 'true' : undefined}
          data-archived={workspace.archived || undefined}
          data-needs={
            row.kind === 'usable'
              ? top
                ? topNeed(top, deferred.has(top.key)).level
                : 'none'
              : undefined
          }
          data-rows="two"
          data-slot={slot}
          aria-keyshortcuts={slot && slotAriaShortcut(slot)}
          title={workspace.displayPath}
          onClick={() => {
            onSelectWorkspace(workspace.id);
          }}
        >
          <WorkspaceRowContent
            name={workspace.name}
            row={row}
            needs={needs}
            deferred={deferred}
            head={head}
          />
        </button>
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
            const line = sessionLine(session);
            const active = session.id === activeSessionId;
            const sessionActions = props.actions.session(session);
            const close = pick(sessionActions, 'close');
            return (
              <RowMenu
                key={session.id}
                label={`Actions for ${session.title}`}
                actions={sessionActions}
                {...menuOf(props, `session:${session.id}`)}
                row={<li className={styles.item} data-active={active || undefined} />}
              >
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
                    <span className={styles.itemStatus} data-voice="detail">
                      {line.text}
                    </span>
                  )}
                </button>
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
  name,
  row,
  needs,
  deferred,
  head,
}: {
  readonly name: string;
  readonly row: WorkspaceRow;
  /** The row's needs, those put off last. */
  readonly needs: readonly Need[];
  readonly deferred: ReadonlySet<string>;
  readonly head: boolean;
}) {
  switch (row.kind) {
    case 'archived':
      return (
        <>
          <span className={styles.lead}>
            <Glyph state="idle" label="archived" />
          </span>
          <span className={styles.itemTitle} data-voice="name">
            {name}
          </span>
        </>
      );
    case 'unavailable':
      return (
        <>
          <span className={styles.lead}>
            <Glyph state="unknown" label={row.text || 'not checked'} />
          </span>
          <span className={styles.itemTitle} data-voice="name">
            {name}
          </span>
          {row.text && (
            <span className={styles.detail} data-voice="detail">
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
          <span className={styles.itemTitle} data-voice="name">
            {name}
          </span>
          {top && <NeedMarks needs={needs} deferred={deferred} />}
          <span className={styles.detail} data-voice="detail">
            {top ? (
              <TopNeed need={top} deferred={deferred.has(top.key)} head={head} />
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

function NeedMarks({
  needs,
  deferred,
}: {
  readonly needs: readonly Need[];
  readonly deferred: ReadonlySet<string>;
}) {
  const { glyphs, label } = needMarks(needs, deferred, maxMarks);
  return (
    <span className={styles.marks} role="img" aria-label={label}>
      {glyphs.map((state, index) => (
        <Glyph key={index} state={state} />
      ))}
    </span>
  );
}

function TopNeed({
  need,
  deferred,
  head,
}: {
  readonly need: Need;
  readonly deferred: boolean;
  readonly head: boolean;
}) {
  const { level, source, word, fact } = topNeed(need, deferred);
  return (
    <>
      <b className={styles.word} data-level={level} data-head={head || undefined}>
        {word}
      </b>{' '}
      <span className={styles.fact} data-source={source}>
        {fact}
      </span>
    </>
  );
}
