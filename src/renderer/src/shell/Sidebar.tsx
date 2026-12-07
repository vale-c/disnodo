import { Archive, FolderPlus, Plus, X } from 'lucide-react';
import { needKinds, type Need } from '@shared/attention';
import type { SlotNumber } from '@shared/keymap';
import type { TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import type { ProjectId, ProjectInfo, WorkspaceId, WorkspaceInfo } from '@shared/workspace';
import { shortcutLabel, slotAriaShortcut } from '../platform';
import { needGlyphs, sessionLine } from '../terminal/session-state';
import { Glyph } from '../ui/Glyph';
import { IconButton } from '../ui/IconButton';
import { Kbd } from '../ui/Kbd';
import type { Selection } from '../workspace/selection';
import { slotOf, slotOrder } from '../workspace/slots';
import type { WorkspaceRow } from '../workspace/workspace-row';
import styles from './Sidebar.module.css';

interface SidebarProps {
  readonly projects: readonly ProjectInfo[];
  readonly workspaces: readonly WorkspaceInfo[];
  readonly sessions: readonly TerminalSessionInfo[];
  /** What each workspace's row says, computed once for the sidebar and the docket. */
  readonly rows: ReadonlyMap<WorkspaceId, WorkspaceRow>;
  /** The workspace the Timetable look plates. */
  readonly headId: WorkspaceId | undefined;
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
          return (
            <section key={project.id} className={styles.project} aria-label={project.name}>
              <div className={styles.projectRow}>
                <h3 className={styles.projectName} data-voice="label" title={project.displayRoot}>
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

function WorkspaceItem({
  workspace,
  row,
  head,
  slot,
  sessions,
  selection,
  activeSessionId,
  onSelectWorkspace,
  onSelectSession,
  onCloseSession,
  onArchive,
}: SidebarProps & {
  readonly workspace: WorkspaceInfo;
  readonly row: WorkspaceRow;
  readonly head: boolean;
  readonly slot: SlotNumber | undefined;
}) {
  const own = sessions.filter((session) => session.workspaceId === workspace.id);
  const selected = selection?.kind === 'workspace' && selection.id === workspace.id;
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
          data-slot={slot}
          aria-keyshortcuts={slot && slotAriaShortcut(slot)}
          title={workspace.displayPath}
          onClick={() => {
            onSelectWorkspace(workspace.id);
          }}
        >
          <WorkspaceRowContent name={workspace.name} row={row} head={head} />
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
                    <span className={styles.itemStatus} data-voice="detail">
                      {line.text}
                    </span>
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

function WorkspaceRowContent({
  name,
  row,
  head,
}: {
  readonly name: string;
  readonly row: WorkspaceRow;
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
      const [top, ...others] = row.needs;
      return (
        <>
          <span className={styles.lead}>
            <Glyph state={row.lead.glyph} label={row.lead.label} />
          </span>
          <span className={styles.itemTitle} data-voice="name">
            {name}
          </span>
          {top && <NeedMarks needs={row.needs} />}
          <span className={styles.detail} data-voice="detail">
            {top ? (
              <TopNeed need={top} head={head} />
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

function TopNeed({ need, head }: { readonly need: Need; readonly head: boolean }) {
  const { level, source, word } = needKinds[need.kind];
  return (
    <>
      <b className={styles.word} data-level={level} data-head={head || undefined}>
        {word}
      </b>{' '}
      <span className={styles.fact} data-source={source}>
        {need.fact}
      </span>
    </>
  );
}
