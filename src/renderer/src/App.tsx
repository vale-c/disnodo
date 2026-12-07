import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { Group, Panel, Separator, useDefaultLayout, usePanelRef } from 'react-resizable-panels';
import type { PanelImperativeHandle } from 'react-resizable-panels';
import type { CommandResult } from '@shared/ipc';
import {
  commandForKey,
  isSlotCommand,
  slotCommand,
  slotOfCommand,
  type AppCommandId,
  type CommandId,
} from '@shared/keymap';
import type { TerminalSessionId } from '@shared/terminal';
import {
  isForgettable,
  type AgentId,
  type ProjectId,
  type WorkspaceId,
  type WorkspaceInfo,
} from '@shared/workspace';
import styles from './App.module.css';
import { platform, shortcutLabel } from './platform';
import { usePreviewState } from './preview/usePreviewState';
import { RunPane, type RunView } from './run/RunPane';
import { CommandPalette, type PaletteCommand } from './shell/CommandPalette';
import { Sidebar } from './shell/Sidebar';
import { TerminalPane } from './shell/TerminalPane';
import { Welcome } from './shell/Welcome';
import { setLook, useLook } from './theme';
import { hasScreen, sessionToShow } from './terminal/session-state';
import { useTerminalSessions } from './terminal/useTerminalSessions';
import type { Landing } from './workspace/attending';
import { docketRows } from './workspace/docket';
import { NewWorkspace } from './workspace/NewWorkspace';
import { PastSessionNote } from './workspace/PastSessionNote';
import { resolveSelection, type Selection } from './workspace/selection';
import { slotOf, slotOrder } from './workspace/slots';
import { useAttending } from './workspace/useAttending';
import { useAgents, useWorkspaces } from './workspace/useWorkspaces';
import { workspaceRow } from './workspace/workspace-row';
import { WorkspaceNext, WorkspaceStart } from './workspace/WorkspaceStart';

const selectedKey = 'disnodo:workspace';
/** Per workspace, the session last shown; sessionStorage survives renderer reloads. */
const activeSessionsKey = 'disnodo:active-sessions';
const initialSize = { cols: 80, rows: 24 };
/** How long an action's failure stays on screen. */
const noticeMs = 8_000;

const commandTitles: Record<Exclude<AppCommandId, 'palette.toggle'>, string> = {
  'workspace.new': 'New workspace',
  'terminal.new': 'New terminal',
  'terminal.close': 'Close terminal',
  'terminal.next': 'Next terminal',
  'terminal.previous': 'Previous terminal',
  'terminal.focus': 'Focus terminal',
  'request.next': 'Next request',
  // The palette names the place it goes to.
  'request.back': 'Back',
  // The palette says what it will do to what is on screen.
  'request.later': 'Put off this request',
  'sidebar.toggle': 'Toggle sidebar',
  'preview.toggle': 'Toggle run pane',
  'preview.reload': 'Reload preview',
  'preview.devtools': 'Preview developer tools',
};

/** Panes manage their own scrolling; a scrollbar on a panel would steal space from the terminal. */
const panelStyle = { overflow: 'hidden', position: 'relative' } as const;

type PaletteCommandId = keyof typeof commandTitles;

interface PanelRequest {
  readonly panel: 'sidebar' | 'preview';
  readonly action: 'toggle' | 'expand' | 'collapse';
}

function apply(panel: PanelImperativeHandle | null, action: PanelRequest['action']): void {
  if (!panel) return;
  if (action === 'expand' || (action === 'toggle' && panel.isCollapsed())) panel.expand();
  else panel.collapse();
}

function readStored<T>(storage: Storage, key: string, fallback: T): T {
  try {
    const value = storage.getItem(key);
    return value === null ? fallback : (JSON.parse(value) as T);
  } catch {
    return fallback;
  }
}

export function App() {
  const api = window.disnodo;
  const { catalog, refresh } = useWorkspaces();
  const agents = useAgents();
  const look = useLook();
  const sessions = useTerminalSessions();
  const preview = usePreviewState();
  const [chosen, setChosen] = useState(() =>
    readStored<Selection | undefined>(localStorage, selectedKey, undefined),
  );
  const [activeSessions, setActiveSessions] = useState(() =>
    readStored<Partial<Record<WorkspaceId, TerminalSessionId>>>(
      sessionStorage,
      activeSessionsKey,
      {},
    ),
  );
  const [runView, setRunView] = useState<RunView>('page');
  const [editingRecipe, setEditingRecipe] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [focusRequest, setFocusRequest] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [previewCollapsed, setPreviewCollapsed] = useState(false);
  const [panelRequest, setPanelRequest] = useState<PanelRequest>();
  const sidebarRef = usePanelRef();
  const previewRef = usePanelRef();
  const layout = useDefaultLayout({ id: 'disnodo:layout', storage: localStorage });

  const projects = catalog?.projects ?? [];
  const workspaces = catalog?.workspaces ?? [];
  const allSessions = sessions ?? [];
  const order = slotOrder(projects, workspaces);
  const selection = resolveSelection(chosen, projects, workspaces);
  const workspace =
    selection?.kind === 'workspace'
      ? workspaces.find((candidate) => candidate.id === selection.id)
      : undefined;
  const projectId = selection?.kind === 'new' ? selection.projectId : workspace?.projectId;
  const project = projects.find((candidate) => candidate.id === projectId);
  const usable = workspace && !workspace.archived && workspace.checkout.kind === 'ready';
  const workspaceSessions = workspace
    ? allSessions.filter((session) => session.workspaceId === workspace.id)
    : [];
  const remembered = workspace && activeSessions[workspace.id];
  const activeSession = sessionToShow(workspaceSessions, remembered ?? undefined);
  const activeId = activeSession?.id;
  const shownWorkspace = workspace?.id ?? null;
  const page = workspace?.environment.phase === 'running' ? workspace.environment.page : null;

  useEffect(() => {
    api.preview.show(shownWorkspace);
  }, [api, shownWorkspace]);

  // Panels move from an effect, so commands built during render never touch their handles.
  useEffect(() => {
    if (!panelRequest) return;
    const panel = panelRequest.panel === 'sidebar' ? sidebarRef : previewRef;
    apply(panel.current, panelRequest.action);
  }, [panelRequest, sidebarRef, previewRef]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => {
      setNotice(undefined);
    }, noticeMs);
    return () => {
      clearTimeout(timer);
    };
  }, [notice]);

  const requestPanel = (panel: PanelRequest['panel'], action: PanelRequest['action']) => {
    setPanelRequest({ panel, action });
  };

  const focusTerminal = () => {
    setFocusRequest((request) => request + 1);
  };

  const choose = (next: Selection) => {
    localStorage.setItem(selectedKey, JSON.stringify(next));
    setChosen(next);
    setRunView('page');
    setEditingRecipe(false);
  };

  const selectWorkspace = (id: WorkspaceId) => {
    choose({ kind: 'workspace', id });
    focusTerminal();
  };

  const newWorkspace = (id: ProjectId | undefined = project?.id ?? projects[0]?.id) => {
    if (id) choose({ kind: 'new', projectId: id });
  };

  const selectSession = (id: TerminalSessionId) => {
    const owner = allSessions.find((session) => session.id === id)?.workspaceId;
    if (!owner) return;
    const next = { ...activeSessions, [owner]: id };
    sessionStorage.setItem(activeSessionsKey, JSON.stringify(next));
    setActiveSessions(next);
    if (owner !== workspace?.id) choose({ kind: 'workspace', id: owner });
    focusTerminal();
  };

  /** Choosing the workspace on screen again would close its recipe editor. */
  const visitWorkspace = (id: WorkspaceId) => {
    if (id === workspace?.id) focusTerminal();
    else selectWorkspace(id);
  };

  const land = ({ selection: target, sessionId, output }: Landing) => {
    if (sessionId !== undefined) selectSession(sessionId);
    else if (target.kind === 'workspace') visitWorkspace(target.id);
    else choose(target);
    if (output) {
      setRunView('output');
      requestPanel('preview', 'expand');
    }
  };

  const rows = new Map(
    workspaces.map((candidate) => [
      candidate.id,
      workspaceRow(
        candidate,
        allSessions.filter((session) => session.workspaceId === candidate.id),
      ),
    ]),
  );
  const attending = useAttending({
    rows: docketRows(order, rows),
    projects,
    selection,
    activeId,
    sessions: allSessions,
    land,
  });

  /** Runs a command, showing its failure if it has one. */
  const attempt = async <T,>(command: Promise<CommandResult<T>>): Promise<T | undefined> => {
    setNotice(undefined);
    const result = await command;
    if (result.ok) return result.value;
    setNotice(result.error);
    return undefined;
  };

  const newSession = async (agent?: AgentId) => {
    if (!usable) return;
    const info = await attempt(
      api.terminal.create({ workspaceId: workspace.id, size: initialSize, agent }),
    );
    if (!info) return;
    const next = { ...activeSessions, [workspace.id]: info.id };
    sessionStorage.setItem(activeSessionsKey, JSON.stringify(next));
    setActiveSessions(next);
    focusTerminal();
  };

  const closeSession = async (id: TerminalSessionId) => {
    if (!(await api.terminal.close(id))) focusTerminal();
  };

  const cycle = (step: 1 | -1) => {
    const index = workspaceSessions.findIndex((session) => session.id === activeId);
    if (index === -1) return;
    const next =
      workspaceSessions[(index + step + workspaceSessions.length) % workspaceSessions.length];
    if (next) selectSession(next.id);
  };

  const addProject = async () => {
    const added = await attempt(api.workspaces.addProject());
    if (!added) return;
    const { workspaces: current } = await refresh();
    const existing = current.find(
      (candidate) => candidate.projectId === added.id && !candidate.archived,
    );
    if (existing) selectWorkspace(existing.id);
    else newWorkspace(added.id);
  };

  /** What is on screen now, for work that finishes later than the render that started it. */
  const onScreen = useRef(selection);
  useLayoutEffect(() => {
    onScreen.current = selection;
  });

  /** A workspace the developer waited for is selected. One they left for other work only appears. */
  const created = async (made: WorkspaceInfo) => {
    await refresh();
    const now = onScreen.current;
    if (now?.kind === 'new' && now.projectId === made.projectId) selectWorkspace(made.id);
  };

  const creationFailed = (name: string, error: string) => {
    setNotice(`Creating ${name} failed: ${error}`);
  };

  const archive = (id: WorkspaceId) => void attempt(api.workspaces.archive(id));
  const restore = (id: WorkspaceId) => void attempt(api.workspaces.restore(id));
  const forget = (id: WorkspaceId) => void attempt(api.workspaces.forget(id));

  const restart = async (id: WorkspaceId) => {
    const stopped = await api.workspaces.stop(id);
    if (stopped.ok) await attempt(api.workspaces.start(id));
    else setNotice(stopped.error);
  };

  const run = (command: CommandId) => {
    if (isSlotCommand(command)) {
      const slot = slotOfCommand(command);
      const target = slot && order[slot - 1];
      if (!target) return;
      setPaletteOpen(false);
      visitWorkspace(target.id);
      return;
    }
    if (command !== 'palette.toggle') setPaletteOpen(false);
    switch (command) {
      case 'palette.toggle':
        setPaletteOpen((open) => !open);
        break;
      case 'workspace.new':
        newWorkspace();
        break;
      case 'terminal.new':
        void newSession();
        break;
      case 'terminal.close':
        if (activeId) void closeSession(activeId);
        break;
      case 'terminal.next':
        cycle(1);
        break;
      case 'terminal.previous':
        cycle(-1);
        break;
      case 'terminal.focus':
        focusTerminal();
        break;
      case 'request.next':
        attending.next();
        break;
      case 'request.back':
        attending.goBack();
        break;
      case 'request.later':
        attending.later();
        break;
      case 'sidebar.toggle':
        requestPanel('sidebar', 'toggle');
        focusTerminal();
        break;
      case 'preview.toggle':
        requestPanel('preview', 'toggle');
        break;
      case 'preview.reload':
        void api.preview.reload();
        break;
      case 'preview.devtools':
        void api.preview.toggleDevTools();
        break;
    }
  };

  const onCommand = useEffectEvent(run);

  useEffect(() => {
    // Capture phase: application chords win over the focused terminal.
    const onKeyDown = (event: KeyboardEvent) => {
      const command = commandForKey(
        {
          code: event.code,
          ctrl: event.ctrlKey,
          meta: event.metaKey,
          shift: event.shiftKey,
          alt: event.altKey,
        },
        platform,
      );
      if (!command) return;
      event.preventDefault();
      event.stopPropagation();
      onCommand(command);
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    const stopNativeCommands = api.onCommand((command) => {
      onCommand(command);
    });
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      stopNativeCommands();
    };
  }, [api]);

  /** Commands that would do something right now; the rest stay out of the palette. */
  const available = (command: PaletteCommandId): boolean => {
    switch (command) {
      case 'workspace.new':
        return projects.length > 0;
      case 'terminal.new':
        return Boolean(usable);
      case 'terminal.close':
      case 'terminal.next':
      case 'terminal.previous':
      case 'terminal.focus':
        return workspaceSessions.length > 0;
      case 'request.next':
        return attending.docket.line.length > 0;
      case 'request.back':
        return attending.back !== undefined;
      case 'request.later':
        return attending.laterTitle !== undefined;
      case 'preview.reload':
      case 'preview.devtools':
        return Boolean(page);
      default:
        return true;
    }
  };

  const contextual = (title: string, enabled: unknown, action: () => void) =>
    enabled ? [{ id: title, title, run: action }] : [];

  const environment = workspace?.environment.phase;
  const runCommand = project?.recipe.kind === 'approved' ? project.recipe.recipe.run : '';
  const running =
    environment === 'setting-up' || environment === 'running' || environment === 'stopping';

  const commandTitle = (command: PaletteCommandId): string => {
    if (command === 'request.back') return `Back to ${attending.back?.name ?? ''}`;
    if (command === 'request.later') return attending.laterTitle ?? commandTitles[command];
    return commandTitles[command];
  };

  const paletteCommands: PaletteCommand[] = [
    ...(Object.keys(commandTitles) as PaletteCommandId[]).filter(available).map((command) => ({
      id: command,
      title: commandTitle(command),
      shortcut: shortcutLabel(command),
      run: () => {
        run(command);
      },
    })),
    ...agents.flatMap((agent) =>
      contextual(`New ${agent.name} session`, usable, () => void newSession(agent.id)),
    ),
    ...(usable
      ? [
          ...contextual('Start service', !running && Boolean(runCommand), () => {
            void attempt(api.workspaces.start(workspace.id));
          }),
          ...contextual('Stop service', running, () => {
            void attempt(api.workspaces.stop(workspace.id));
          }),
          ...contextual('Restart service', environment === 'running', () => {
            void restart(workspace.id);
          }),
          ...contextual('Run setup again', !running, () => {
            void attempt(api.workspaces.setup(workspace.id));
          }),
          ...contextual(runView === 'page' ? 'Show output' : 'Show page', page, () => {
            setRunView(runView === 'page' ? 'output' : 'page');
            requestPanel('preview', 'expand');
          }),
          ...contextual('Open workspace folder', true, () => {
            void attempt(api.workspaces.reveal(workspace.id));
          }),
          ...contextual('Archive workspace', true, () => {
            archive(workspace.id);
          }),
        ]
      : []),
    ...contextual('Edit recipe', project?.recipe.kind === 'approved' && !running, () => {
      setEditingRecipe(true);
      requestPanel('preview', 'expand');
    }),
    ...contextual('Restore workspace', workspace?.archived, () => {
      if (workspace) restore(workspace.id);
    }),
    ...contextual(
      'Forget workspace',
      workspace && !workspace.archived && isForgettable(workspace.checkout),
      () => {
        if (workspace) forget(workspace.id);
      },
    ),
    { id: 'project.add', title: 'Add project', run: () => void addProject() },
    ...order
      .filter((candidate) => candidate.id !== workspace?.id)
      .map((candidate) => {
        const slot = slotOf(order, candidate.id);
        return {
          id: `workspace:${candidate.id}`,
          title: `Workspace: ${candidate.name}`,
          shortcut: slot && shortcutLabel(slotCommand(slot)),
          run: () => {
            selectWorkspace(candidate.id);
          },
        };
      }),
    ...workspaceSessions.map((session) => ({
      id: `terminal:${session.id}`,
      title: `Terminal: ${session.title}`,
      run: () => {
        selectSession(session.id);
      },
    })),
    {
      id: 'look.toggle',
      title: look === 'graphite' ? 'Try the Timetable look (trial)' : 'Use the Graphite look',
      run: () => {
        setLook(look === 'graphite' ? 'timetable' : 'graphite');
      },
    },
    { id: 'app.devtools', title: 'Developer tools', run: () => void api.toggleDevTools() },
  ];

  const palette = (
    <CommandPalette
      open={paletteOpen}
      commands={paletteCommands}
      onClose={() => {
        setPaletteOpen(false);
      }}
    />
  );

  if (!catalog) return null;
  if (projects.length === 0) {
    return (
      <>
        <Welcome error={notice} onAddProject={() => void addProject()} />
        {palette}
      </>
    );
  }

  const hasOtherWork = workspaces.some((candidate) => !candidate.archived);

  return (
    <div className={styles.app}>
      <Group
        id="main"
        className={styles.group}
        defaultLayout={layout.defaultLayout}
        onLayoutChanged={layout.onLayoutChanged}
      >
        <Panel
          id="sidebar-panel"
          style={panelStyle}
          panelRef={sidebarRef}
          defaultSize={232}
          minSize={180}
          maxSize={360}
          collapsible
          groupResizeBehavior="preserve-pixel-size"
          onResize={(size) => {
            setSidebarCollapsed(size.inPixels === 0);
          }}
        >
          <Sidebar
            projects={projects}
            workspaces={workspaces}
            sessions={allSessions}
            rows={rows}
            deferred={attending.deferred}
            headId={attending.head}
            selection={selection}
            activeSessionId={activeId}
            onSelectWorkspace={selectWorkspace}
            onSelectSession={selectSession}
            onCloseSession={(id) => void closeSession(id)}
            onNewWorkspace={newWorkspace}
            onArchive={archive}
            onAddProject={() => void addProject()}
            onOpenPalette={() => {
              setPaletteOpen(true);
            }}
          />
        </Panel>
        <Separator className={styles.separator} />
        <Panel id="terminal-panel" style={panelStyle} minSize={280}>
          <TerminalPane
            sessions={allSessions}
            activeId={activeId}
            context={workspace?.name ?? project?.name}
            focusRequest={focusRequest}
            docket={attending.docket}
            back={attending.back}
            onNext={attending.next}
            onBack={attending.goBack}
            onFocusTerminal={focusTerminal}
            sidebarCollapsed={sidebarCollapsed}
            previewCollapsed={previewCollapsed}
            onNewTerminal={usable ? () => void newSession() : undefined}
            onShowSidebar={() => {
              requestPanel('sidebar', 'expand');
            }}
            onShowPreview={() => {
              requestPanel('preview', 'expand');
            }}
          >
            {workspace && activeSession && !hasScreen(activeSession) ? (
              // Keyed, so the next note never inherits focus from the Close that led to it.
              <PastSessionNote
                key={activeSession.id}
                session={activeSession}
                onClose={() => void closeSession(activeSession.id)}
              >
                <WorkspaceNext
                  workspace={workspace}
                  agents={agents}
                  startLabel="Start a new session in this workspace"
                  onStart={(agent) => void newSession(agent)}
                  onRestore={() => {
                    restore(workspace.id);
                  }}
                  onForget={() => {
                    forget(workspace.id);
                  }}
                />
              </PastSessionNote>
            ) : selection?.kind === 'new' && project ? (
              <NewWorkspace
                key={project.id}
                project={project}
                onCreated={(made) => void created(made)}
                onAbandonedFailure={creationFailed}
                onCancel={
                  hasOtherWork
                    ? () => {
                        const fallback = resolveSelection(undefined, projects, workspaces);
                        if (fallback) choose(fallback);
                      }
                    : undefined
                }
              />
            ) : (
              workspace && (
                <WorkspaceStart
                  workspace={workspace}
                  agents={agents}
                  onStart={(agent) => void newSession(agent)}
                  onRestore={() => {
                    restore(workspace.id);
                  }}
                  onForget={() => {
                    forget(workspace.id);
                  }}
                />
              )
            )}
          </TerminalPane>
          {notice && (
            <p className={styles.notice} role="alert">
              {notice}
            </p>
          )}
        </Panel>
        <Separator className={styles.separator} />
        <Panel
          id="preview-panel"
          style={panelStyle}
          panelRef={previewRef}
          defaultSize="42%"
          minSize={240}
          collapsible
          onResize={(size) => {
            setPreviewCollapsed(size.inPixels === 0);
          }}
        >
          <RunPane
            key={workspace?.id ?? project?.id}
            project={project}
            workspace={workspace}
            preview={preview}
            view={runView}
            onViewChange={setRunView}
            editingRecipe={editingRecipe}
            onEditRecipe={setEditingRecipe}
            obscured={paletteOpen}
            onCollapse={() => {
              requestPanel('preview', 'collapse');
            }}
          />
        </Panel>
      </Group>
      {palette}
    </div>
  );
}
