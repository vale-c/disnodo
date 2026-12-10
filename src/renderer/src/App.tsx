import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { Group, Panel, Separator, useDefaultLayout, usePanelRef } from 'react-resizable-panels';
import type { PanelImperativeHandle } from 'react-resizable-panels';
import { editorNames, type EditorId } from '@shared/editor';
import type { CommandResult, CreateTerminalRequest, NotificationTarget } from '@shared/ipc';
import {
  commandForKey,
  isSlotCommand,
  slotCommand,
  slotOfCommand,
  type AppCommandId,
  type CommandId,
} from '@shared/keymap';
import type { AgentDelivery, TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';
import { maxAddressLength } from '@shared/web-address';
import {
  currentBranch,
  nameRefusals,
  type ProjectId,
  type ProjectInfo,
  type Removal,
  type WorkspaceId,
  type WorkspaceInfo,
} from '@shared/workspace';
import { agentName, canResume, type AgentId } from '@shared/agents';
import styles from './App.module.css';
import { useLive } from './live';
import { platform, shortcutLabel } from './platform';
import type { DiffStyle } from './changes/ChangesView';
import { useChangeSummaries, usePullRequests } from './changes/useChanges';
import { panelTabs, type PanelTab } from './run/dock';
import { RunControl } from './run/RunControl';
import { RunPane, type RunView } from './run/RunPane';
import { CommandPalette, type PaletteCommand } from './shell/CommandPalette';
import { Sidebar, type RowActions } from './shell/Sidebar';
import { TerminalPane } from './shell/TerminalPane';
import { TerminalView } from './terminal/TerminalView';
import { useRename, type RenameTarget } from './shell/useRename';
import { useRowMenu } from './shell/useRowMenu';
import { Welcome } from './shell/Welcome';
import { AddProject } from './shell/AddProject';
import { SettingsDialog } from './settings/SettingsDialog';
import { useSettings } from './settings/useSettings';
import { hasScreen, sessionToShow } from './terminal/session-state';
import { FollowUpBar } from './terminal/FollowUpBar';
import { useFollowUps, useSentHistory } from './terminal/useFollowUps';
import { Button } from './ui/Button';
import type { RowAction } from './ui/RowMenu';
import {
  editorChoices,
  editorOf,
  isEditorAction,
  isProjectForgettable,
  projectActionTitles,
  sessionActionTitles,
  workspaceActions,
  workspaceActionTitle,
  workspaceActionTitles,
  type WorkspaceAction,
} from './workspace/actions';
import { placeOf, type Landing } from './workspace/attending';
import { docketRows } from './workspace/docket';
import { siblingAttempts } from './workspace/attempts';
import { NewWorkspace, startInBackground, type Attempt, type Task } from './workspace/NewWorkspace';
import { PastSessionNote } from './workspace/PastSessionNote';
import { noTrail, previousOf, trailTo } from './workspace/previous';
import { resolveSelection, type Selection } from './workspace/selection';
import { slotOf, slotOrder } from './workspace/slots';
import { DeleteWorkspace } from './workspace/DeleteWorkspace';
import { HandOff, handOffTitle } from './workspace/HandOff';
import { useAttending } from './workspace/useAttending';
import { sessionArrivals, useDesktopNotifications } from './workspace/notify';
import { useSeen, withoutSeen } from './workspace/seen';
import { useTaskTitles } from './workspace/useTaskTitles';
import { useAgents, useEditors, useWorkspaces } from './workspace/useWorkspaces';
import { workspaceRow } from './workspace/workspace-row';
import { WorkspaceNext, WorkspaceStart } from './workspace/WorkspaceStart';
import { useStored } from './useStored';

const initialSize = { cols: 80, rows: 24 };
const noticeMs = 8_000;
/** A notice that only confirms covers the terminal's last lines, so it goes sooner. */
const confirmationMs = 2_500;

interface Notice {
  readonly tone: 'failure' | 'done';
  readonly text: string;
  readonly action?: RowAction;
  /** Stays as long as a failure: it says where something is now. */
  readonly lasting?: true;
}

type SessionMap = Partial<Record<WorkspaceId, TerminalSessionId>>;

const commandTitles: Record<Exclude<AppCommandId, 'palette.toggle'>, string> = {
  'workspace.new': 'New task',
  'workspace.previous': 'Previous workspace',
  'terminal.new': 'New terminal',
  'terminal.close': 'Close terminal',
  'terminal.next': 'Next terminal',
  'terminal.previous': 'Previous terminal',
  'terminal.focus': 'Focus terminal',
  'request.next': 'Next request',
  'sidebar.toggle': 'Toggle sidebar',
  'preview.toggle': 'Toggle dock',
  'preview.reload': 'Reload page',
  'preview.devtools': 'Browser developer tools',
  'preview.inspect': 'Inspect an element in the browser',
  'changes.toggle': 'Show changes',
  'settings.open': 'Settings',
  'agent.new': 'New agent session',
  'agent.followUp': 'Queue a follow-up',
  'app.quitAndStop': 'Quit and stop all sessions',
};

/** Panes scroll themselves; a panel scrollbar would steal space from the terminal. */
const panelStyle = { overflow: 'hidden', position: 'relative' } as const;

type PaletteCommandId = keyof typeof commandTitles;

function movePanel(
  panel: PanelImperativeHandle | null,
  action: 'toggle' | 'expand' | 'collapse',
): void {
  if (!panel) return;
  if (action === 'expand' || (action === 'toggle' && panel.isCollapsed())) panel.expand();
  else panel.collapse();
}

const when = <const T,>(condition: unknown, item: T): T[] => (condition ? [item] : []);

export function App() {
  const api = window.disnodo;
  const { catalog, refresh } = useWorkspaces();
  const { agents, refresh: refreshAgents } = useAgents();
  const { settings, change: changeSettings } = useSettings();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const defaultAgent = agents.find((agent) => agent.id === settings.agent) ?? agents[0];
  const { editors, refresh: refreshEditors } = useEditors();
  const sessions = useLive(
    () => api.terminal.list(),
    (changed) => api.terminal.onChanged(changed),
  );
  const preview = useLive(
    () => api.preview.state(),
    (changed) => api.preview.onChanged(changed),
  );
  const [chosen, setChosen] = useStored<Selection | undefined>(
    localStorage,
    'disnodo:workspace',
    undefined,
  );
  // sessionStorage: the session last shown survives a renderer reload, not a relaunch.
  const [activeSessions, setActiveSessions] = useStored<SessionMap>(
    sessionStorage,
    'disnodo:active-sessions',
    {},
  );
  const [dockedSessions, setDockedSessions] = useStored<SessionMap>(
    sessionStorage,
    'disnodo:docked-sessions',
    {},
  );
  const [dockFocus, setDockFocus] = useState(0);
  const [dockFocusOnShow, setDockFocusOnShow] = useState(false);
  const [trail, setTrail] = useState(noTrail);
  const [runView, setRunView] = useState<RunView>('page');
  const [dockTabs, setDockTabs] = useStored<Readonly<Record<string, PanelTab>>>(
    localStorage,
    'disnodo:dock-tabs',
    {},
  );
  const [dockWanted, wantDock] = useStored(localStorage, 'disnodo:dock-open', true);
  const changeSummaries = useChangeSummaries();
  const [diffStyle, setDiffStyle] = useStored<DiffStyle>(
    localStorage,
    'disnodo:diff-style',
    'unified',
  );
  const [runSetupOpen, setRunSetupOpen] = useState(false);
  const [focusAddress, setFocusAddress] = useState(false);
  const [inspectRequest, setInspectRequest] = useState(0);
  const clearFocusAddress = useCallback(() => {
    setFocusAddress(false);
  }, []);
  const [notice, setNotice] = useState<Notice>();
  const [focusRequest, setFocusRequest] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [deleting, setDeleting] = useState<{ workspace: WorkspaceInfo; removal: Removal } | null>(
    null,
  );
  const [handingOff, setHandingOff] = useState<TerminalSessionInfo | null>(null);
  const sentHistory = useSentHistory();
  const followUps = useFollowUps(sessions ?? [], (session, text) => {
    sentHistory.remember(session.workspaceId, text);
  });
  const [followUpFocus, setFollowUpFocus] = useState<TerminalSessionId>();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const sidebarRef = usePanelRef();
  const previewRef = usePanelRef();
  const layout = useDefaultLayout({ id: 'disnodo:layout', storage: localStorage });

  const projects = catalog?.projects ?? [];
  const workspaces = catalog?.workspaces ?? [];
  const hasOtherWork = workspaces.some((candidate) => !candidate.archived);
  const pullRequests = usePullRequests(
    workspaces
      .filter((candidate) => !candidate.archived)
      .map((candidate) => `${candidate.id}:${candidate.checkout.kind}`)
      .join(),
  );
  const allSessions = sessions ?? [];
  const nameFromAgent = useTaskTitles(workspaces, allSessions);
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
  const docked = new Set(Object.values(dockedSessions).filter((id) => id !== undefined));
  const dockedSession =
    workspace && workspaceSessions.find((session) => session.id === dockedSessions[workspace.id]);
  const centreSessions = workspaceSessions.filter((session) => !docked.has(session.id));
  const remembered = workspace && activeSessions[workspace.id];
  const activeSession = sessionToShow(centreSessions, remembered ?? undefined);
  const activeId = activeSession?.id;
  const previousId = previousOf(trail, workspace?.id);
  const previous = workspaces.find((candidate) => candidate.id === previousId);
  const page = workspace?.environment.phase === 'running' ? workspace.environment.page : null;
  const dockShown = Boolean(usable) && dockWanted;
  const stored = workspace && dockTabs[workspace.id];
  const dockTab = panelTabs.find((tab) => tab === stored);
  const showDockTab = (tab: PanelTab, id = workspace?.id) => {
    if (!id) return;
    setDockTabs((now) => ({ ...now, [id]: tab }));
    wantDock(true);
  };
  const toggleDockTab = (tab: PanelTab) => {
    if (dockTab === tab && dockShown) wantDock(false);
    else showDockTab(tab);
  };

  const shownWorkspace = workspace?.id ?? null;
  useEffect(() => {
    api.preview.show(shownWorkspace);
  }, [api, shownWorkspace]);

  useEffect(() => {
    movePanel(previewRef.current, dockShown ? 'expand' : 'collapse');
  }, [dockShown, previewRef]);

  useEffect(() => {
    if (!notice) return;
    const confirms = notice.tone === 'done' && !notice.action && !notice.lasting;
    const timer = setTimeout(
      () => {
        setNotice(undefined);
      },
      confirms ? confirmationMs : noticeMs,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [notice]);

  // Through state and an effect: the palette's actions are built during render, where
  // react-hooks/refs forbids reaching a panel handle.
  const [sidebarMove, setSidebarMove] = useState<{ action: 'toggle' | 'expand' }>();
  useEffect(() => {
    if (sidebarMove) movePanel(sidebarRef.current, sidebarMove.action);
  }, [sidebarMove, sidebarRef]);
  const moveSidebar = (action: 'toggle' | 'expand') => {
    setSidebarMove({ action });
  };

  const focusTerminal = () => {
    setFocusRequest((request) => request + 1);
  };
  const rowMenus = useRowMenu(focusTerminal);
  const renaming = useRename(focusTerminal);

  const choose = (next: Selection) => {
    // Every way out of a workspace passes here, so this is where Previous workspace learns of it.
    setTrail((current) => trailTo(current, workspace?.id, next));
    setChosen(next);
    setRunView('page');
    setRunSetupOpen(false);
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
    if (docked.has(id)) {
      if (owner !== workspace?.id) choose({ kind: 'workspace', id: owner });
      showDockTab('terminal', owner);
      setDockFocusOnShow(true);
      setDockFocus((request) => request + 1);
      return;
    }
    setActiveSessions((now) => ({ ...now, [owner]: id }));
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
      if (target.kind === 'workspace') showDockTab('preview', target.id);
    }
  };

  const reportedRows = new Map(
    workspaces.map((candidate) => [
      candidate.id,
      workspaceRow(
        candidate,
        allSessions.filter((session) => session.workspaceId === candidate.id),
      ),
    ]),
  );
  useDesktopNotifications(
    catalog && sessions
      ? sessionArrivals(
          reportedRows,
          new Map(workspaces.map((candidate) => [candidate.id, candidate.name])),
          sessions,
        )
      : undefined,
    settings.notify,
    (notification) => {
      api.notify(notification);
    },
  );
  const seen = useSeen(reportedRows, placeOf(selection, activeId));
  const rows = new Map([...reportedRows].map(([id, row]) => [id, withoutSeen(row, seen)] as const));
  const attending = useAttending({
    rows: docketRows(order, rows),
    selection,
    activeId,
    land,
  });

  const attempt = async <T,>(command: Promise<CommandResult<T>>): Promise<T | undefined> => {
    setNotice(undefined);
    const result = await command;
    if (result.ok) return result.value;
    setNotice({ tone: 'failure', text: result.error });
    return undefined;
  };

  /** Starts a session, which becomes the one its workspace shows. */
  const startSession = async (
    workspaceId: WorkspaceId,
    request: Omit<CreateTerminalRequest, 'workspaceId' | 'size'> = {},
  ) => {
    const info = await attempt(api.terminal.create({ workspaceId, size: initialSize, ...request }));
    if (info) setActiveSessions((now) => ({ ...now, [workspaceId]: info.id }));
    return info?.id;
  };

  const installAgent = async (agent: AgentId) => {
    if (!usable || !(await startSession(workspace.id, { install: agent }))) return;
    setSettingsOpen(false);
    focusTerminal();
  };

  /** Shows the dock's shell, opening one when it has none. Only `focus` moves the keyboard. */
  const openDockTerminal = async (focus: boolean) => {
    if (!usable) return;
    showDockTab('terminal');
    setDockFocusOnShow(focus);
    if (!dockedSession || !hasScreen(dockedSession)) {
      const info = await attempt(
        api.terminal.create({ workspaceId: workspace.id, size: initialSize }),
      );
      if (!info) return;
      setDockedSessions((now) => ({ ...now, [info.workspaceId]: info.id }));
    }
    if (focus) setDockFocus((request) => request + 1);
  };

  const newSession = async (agent?: AgentId) => {
    if (!usable) return;
    if (await startSession(workspace.id, { agent })) focusTerminal();
  };

  const runningAgents = workspaceSessions.filter(
    (session) => session.agent !== undefined && session.status.kind === 'running',
  );
  /** Into the agent on screen, else the latest running one; main delivers only to one not blocked. */
  const sending = useRef(false);
  const sendToAgent = async (text: string, subject = 'the review'): Promise<boolean> => {
    // A second click while main checks the first send would send twice.
    if (sending.current) return false;
    sending.current = true;
    try {
      return await deliverToAgent(text, subject);
    } finally {
      sending.current = false;
    }
  };
  const deliverToAgent = async (text: string, subject: string): Promise<boolean> => {
    const target = runningAgents.find((session) => session.id === activeId) ?? runningAgents.at(-1);
    if (!target) {
      setNotice({
        tone: 'failure',
        text: `No agent is running in this workspace. Start one, then send ${subject}.`,
      });
      return false;
    }
    let delivery: AgentDelivery;
    try {
      delivery = await api.terminal.sendToAgent(target.id, text);
    } catch (error) {
      setNotice({
        tone: 'failure',
        text: `${subject[0]?.toUpperCase() ?? ''}${subject.slice(1)} could not be sent: ${error instanceof Error ? error.message : String(error)}`,
      });
      return false;
    }
    if (!delivery.sent) {
      setNotice({
        tone: 'failure',
        text:
          delivery.reason === 'blocked'
            ? `${target.title} is waiting on you (${delivery.need}). Answer it, then send ${subject}.`
            : `${target.title} is no longer running, so ${subject} was not sent. Start an agent, then send it.`,
      });
      selectSession(target.id);
      return false;
    }
    sentHistory.remember(target.workspaceId, text);
    selectSession(target.id);
    focusTerminal();
    setNotice({ tone: 'done', text: `Sent ${subject} to ${target.title}.` });
    return true;
  };

  const closeSession = async (id: TerminalSessionId) => {
    if (!(await api.terminal.close(id))) focusTerminal();
  };

  const cycle = (step: 1 | -1) => {
    const index = centreSessions.findIndex((session) => session.id === activeId);
    if (index === -1) return;
    const next = centreSessions[(index + step + centreSessions.length) % centreSessions.length];
    if (next) selectSession(next.id);
  };

  const [addingProject, setAddingProject] = useState<false | 'any' | 'clone' | 'new'>(false);
  const addProject = () => {
    setAddingProject('any');
  };
  const added = async (added: ProjectInfo) => {
    const { workspaces: current } = await refresh();
    const existing = current.find(
      (candidate) => candidate.projectId === added.id && !candidate.archived,
    );
    if (existing) selectWorkspace(existing.id);
    else newWorkspace(added.id);
  };

  /** What is on screen now, for work that finishes after the render that started it. */
  const onScreen = useRef(selection);
  const latestSelectWorkspace = useRef(selectWorkspace);
  useLayoutEffect(() => {
    onScreen.current = selection;
    latestSelectWorkspace.current = selectWorkspace;
  });
  const isOnScreen = (id: WorkspaceId | undefined) =>
    onScreen.current?.kind === 'workspace' && onScreen.current.id === id;

  const created = async (
    made: WorkspaceInfo,
    waited: boolean,
    task: Task | undefined,
    attempt: Attempt | undefined,
  ) => {
    const { workspaces: current } = await refresh();
    const now = onScreen.current;
    const shown = waited && now?.kind === 'new' && now.projectId === made.projectId;
    if (shown) selectWorkspace(made.id);
    // The task was asked for, so its agent starts even if the form was left meanwhile.
    if (!task) return;
    const started = await startSession(made.id, { agent: task.agent, prompt: task.prompt });
    if (!started) return;
    // Attempts keep the task's name, which is what groups them.
    if (!attempt) nameFromAgent(made, started, task.prompt);
    if (shown) {
      focusTerminal();
      return;
    }
    // Attempts at one task say so once, when the last has started, and open at the first.
    if (attempt && attempt.index < attempt.names.length - 1) return;
    const first = attempt
      ? current.find(
          (candidate) =>
            candidate.projectId === made.projectId && candidate.name === attempt.names[0],
        )
      : made;
    const firstShown = isOnScreen(first?.id);
    setNotice({
      tone: 'done',
      text: attempt
        ? `Started ${attempt.names.length} attempts at the task${firstShown ? '' : ' in the background'}.`
        : `Started ${made.name} in the background.`,
      ...(first &&
        !firstShown && {
          action: {
            id: 'open',
            title: 'Open',
            run: () => {
              // Run renders later, when the workspace on screen is another one than now.
              latestSelectWorkspace.current(first.id);
            },
          },
        }),
    });
  };

  const [backgroundRequest, setBackgroundRequest] = useState(0);
  const leaveForm = () => {
    const back = previous && !previous.archived ? previous : undefined;
    if (back) {
      selectWorkspace(back.id);
      return;
    }
    const fallback = resolveSelection(undefined, projects, workspaces);
    if (fallback) choose(fallback);
    focusTerminal();
  };

  const creationFailed = (name: string, error: string) => {
    setNotice({ tone: 'failure', text: `Creating ${name} failed: ${error}` });
  };

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice({ tone: 'done', text: `Copied ${what}.` });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      setNotice({ tone: 'failure', text: `Copying ${what} failed: ${reason}` });
    }
  };

  /** Edits a name where it is read, which needs its row on screen. */
  const beginRename = (target: RenameTarget) => {
    if (sidebarCollapsed) moveSidebar('expand');
    // The menu that offered it ends first, so the keyboard is back where the edit returns it.
    rowMenus.dismiss();
    renaming.begin(target);
  };

  const commitRename = (text: string): boolean => {
    const target = renaming.target;
    const name = text.trim();
    if (target?.kind === 'workspace') {
      const renamed = workspaces.find((candidate) => candidate.id === target.id);
      const owner = projects.find((candidate) => candidate.id === renamed?.projectId);
      const taken = workspaces.some(
        (other) =>
          other.projectId === renamed?.projectId && other.id !== target.id && other.name === name,
      );
      const refusal =
        name === '' ? nameRefusals.empty : taken && nameRefusals.taken(owner?.name ?? '', name);
      if (refusal) {
        setNotice({ tone: 'failure', text: refusal });
        return false;
      }
    }
    // The keyboard goes back before the name is sent, so keys typed next reach what was there.
    renaming.end('done');
    if (target?.kind === 'workspace') void attempt(api.workspaces.rename(target.id, name));
    else if (target) void api.terminal.rename(target.id, name);
    return true;
  };

  const forgetProject = async (target: ProjectInfo) => {
    const folders = await attempt(api.workspaces.forgetProject(target.id));
    // Null when the user kept the jobs that forgetting would have ended.
    if (!folders) return;
    const left =
      folders.length === 0
        ? ''
        : ` Its ${folders.length === 1 ? 'workspace folder stays' : `${folders.length} workspace folders stay`} in ${target.workspacesDisplayRoot}.`;
    setNotice({
      tone: 'done',
      text: `Forgot ${target.name}. No file was changed.${left}`,
      lasting: true,
    });
    focusTerminal();
  };

  // A program can mark megabytes as one link; one character past the limit still gets refused.
  const openLink = (address: string) =>
    attempt(api.openLink(address.slice(0, maxAddressLength + 1)));

  /** Opening in an editor makes it the choice. */
  const openInEditor = async (target: WorkspaceInfo, editor: EditorId) => {
    const result = await api.workspaces.openInEditor(target.id, editor);
    if (!result.ok) {
      setNotice({ tone: 'failure', text: result.error });
      return;
    }
    // Said once, when there was another it could have been.
    if (editors.chosen === null && editors.found.length > 1) {
      setNotice({
        tone: 'done',
        text: `Workspaces now open in ${editorNames[editor]}. The palette offers the others.`,
      });
    }
    await refreshEditors();
  };

  const chooseEditor = async (editor: EditorId) => {
    const result = await api.workspaces.chooseEditor(editor);
    if (result.ok)
      setNotice({ tone: 'done', text: `Workspaces now open in ${editorNames[editor]}.` });
    else setNotice({ tone: 'failure', text: result.error });
    await refreshEditors();
  };

  /**
   * The runtime refuses a recipe that is missing or changed on disk; the recipe editor then opens
   * if the workspace is still on screen. No run command is known only after setup, so a notice.
   */
  const runService = async (target: WorkspaceInfo): Promise<void> => {
    const outcome = await attempt(api.workspaces.start(target.id));
    if (outcome === undefined || outcome === 'started') return;
    if (outcome === 'no-run-command') {
      setNotice({
        tone: 'failure',
        text: `How ${target.name} runs has no run command, so nothing serves a page.`,
      });
    } else if (isOnScreen(target.id)) setRunSetupOpen(true);
    else
      setNotice({
        tone: 'failure',
        text: `${target.name} has no approved way to run. Open it and press Run.`,
      });
  };

  const askAgentToSetUpRun = (target: ProjectInfo) => {
    void sendToAgent(
      [
        `Set up how this project runs in Disnodo. Write ${target.displayRoot}/.disnodo/environment.json`,
        'in the main checkout, not in this worktree, as JSON with three keys:',
        '"setup", one command that prepares a fresh worktree, such as installing dependencies;',
        '"run", one command that starts the development server, which must listen on the port in $PORT;',
        'and "files", untracked files such as .env to copy into each worktree.',
        'Each command is one line. Do not run them: I review and approve the file in Disnodo.',
        'If you cannot write outside this worktree, show me the file instead.',
      ].join(' '),
      'the request',
    );
  };

  const actOn = async (target: WorkspaceInfo, action: WorkspaceAction): Promise<void> => {
    const { id, name } = target;
    if (isEditorAction(action)) {
      const editor = editorOf(action);
      if (editor) await openInEditor(target, editor);
      return;
    }
    switch (action) {
      case 'start':
        await runService(target);
        break;
      case 'stop':
        await attempt(api.workspaces.stop(id));
        break;
      case 'restart': {
        const stopped = await api.workspaces.stop(id);
        if (stopped.ok) await runService(target);
        else setNotice({ tone: 'failure', text: stopped.error });
        break;
      }
      case 'setup':
        await attempt(api.workspaces.setup(id));
        break;
      case 'rename':
        beginRename({ kind: 'workspace', id });
        break;
      case 'move-up':
        await attempt(api.workspaces.move(id, 'start'));
        break;
      case 'move-down':
        await attempt(api.workspaces.move(id, 'end'));
        break;
      case 'reveal':
        await attempt(api.workspaces.reveal(id));
        break;
      case 'open-page':
        await attempt(api.workspaces.openPage(id));
        break;
      case 'copy-path':
        await copy(target.path, `the path of ${name}`);
        break;
      case 'copy-branch':
        await copy(currentBranch(target), `the branch name of ${name}`);
        break;
      case 'archive':
        // False when the user kept the jobs that archiving would have ended.
        if (await attempt(api.workspaces.archive(id))) {
          setNotice({
            tone: 'done',
            text: `Archived ${name}. Restoring it brings back the workspace, not what was running in it.`,
            action: {
              id: 'restore',
              title: workspaceActionTitles.restore,
              run: () => void actOn(target, 'restore'),
            },
          });
        }
        break;
      case 'keep': {
        // Archive keeps every file and branch, so nothing is asked and the notice is the way back.
        const archived: WorkspaceInfo[] = [];
        for (const other of siblingAttempts(target, workspaces)) {
          if (!(await attempt(api.workspaces.archive(other.id)))) break;
          archived.push(other);
        }
        if (archived.length === 0) break;
        if (archived.some((other) => isOnScreen(other.id))) latestSelectWorkspace.current(id);
        const many = archived.length > 1;
        setNotice({
          tone: 'done',
          text: `Kept ${name}. Archived ${many ? `the other ${archived.length} attempts` : archived[0]?.name}, with every file.`,
          action: {
            id: 'restore',
            title: many ? 'Restore them' : workspaceActionTitles.restore,
            run: () => {
              void (async () => {
                for (const other of archived) {
                  const restored = await api.workspaces.restore(other.id);
                  if (!restored.ok) {
                    setNotice({ tone: 'failure', text: restored.error });
                    return;
                  }
                }
              })();
            },
          },
        });
        break;
      }
      case 'restore':
        await attempt(api.workspaces.restore(id));
        break;
      case 'forget':
        await attempt(api.workspaces.forget(id));
        break;
      case 'delete': {
        const removal = await attempt(api.workspaces.removal(id));
        if (removal) setDeleting({ workspace: target, removal });
        break;
      }
    }
  };

  const canHandOff = (target: TerminalSessionInfo): boolean => {
    const owner = workspaces.find((candidate) => candidate.id === target.workspaceId);
    return (
      target.agent !== undefined &&
      owner !== undefined &&
      !owner.archived &&
      owner.checkout.kind === 'ready' &&
      agents.length > 0
    );
  };

  const canFollowUp = (target: TerminalSessionInfo): boolean =>
    target.agent !== undefined && target.status.kind === 'running';

  const composeFollowUp = (target: TerminalSessionInfo) => {
    if (target.workspaceId !== workspace?.id) choose({ kind: 'workspace', id: target.workspaceId });
    selectSession(target.id);
    followUps.compose(target.id, true);
    setFollowUpFocus(target.id);
  };

  const handOff = async (from: TerminalSessionInfo, agent: AgentId, note: string) => {
    setHandingOff(null);
    const started = await startSession(from.workspaceId, { agent, prompt: note });
    if (started) sentHistory.remember(from.workspaceId, note);
    // The developer asked for the new agent, so it is what the keyboard goes to.
    if (started && from.workspaceId !== workspace?.id) {
      choose({ kind: 'workspace', id: from.workspaceId });
    }
    focusTerminal();
  };

  /** The rows, their menus and the palette all read this. */
  const rowActions: RowActions = {
    project: (target) => [
      {
        id: 'new-workspace',
        title: commandTitles['workspace.new'],
        run: () => {
          newWorkspace(target.id);
        },
      },
      ...when(isProjectForgettable(target, workspaces), {
        id: 'forget',
        title: projectActionTitles.forget,
        run: () => void forgetProject(target),
      }),
    ],
    workspace: (target) =>
      workspaceActions(
        target,
        projects.find(({ id }) => id === target.projectId),
        order.filter((listed) => listed.projectId === target.projectId),
        editors,
      ).map((action) => ({
        id: action,
        title: workspaceActionTitle(action),
        run: () => void actOn(target, action),
      })),
    session: (target) => [
      // An earlier run's session has no program, and keeps the name it ended with.
      ...when(hasScreen(target), {
        id: 'rename',
        title: sessionActionTitles.rename,
        run: () => {
          beginRename({ kind: 'session', id: target.id });
        },
      }),
      ...when(canFollowUp(target), {
        id: 'followUp',
        title: commandTitles['agent.followUp'],
        run: () => {
          rowMenus.dismiss();
          composeFollowUp(target);
        },
      }),
      ...when(canHandOff(target), {
        id: 'handoff',
        title: handOffTitle,
        run: () => {
          rowMenus.dismiss();
          setHandingOff(target);
        },
      }),
      {
        id: 'close',
        title: commandTitles['terminal.close'],
        run: () => void closeSession(target.id),
      },
    ],
  };

  const run = (command: CommandId) => {
    // A command leaves no menu open over what it changes, and no name half edited.
    rowMenus.dismiss();
    renaming.end('done');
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
      case 'workspace.previous':
        // Leaving for it makes this workspace the previous one, so the key goes back and forth.
        if (previous) land({ selection: { kind: 'workspace', id: previous.id } });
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
      case 'sidebar.toggle':
        moveSidebar('toggle');
        focusTerminal();
        break;
      case 'preview.toggle':
        if (usable) wantDock(!dockShown);
        break;
      case 'preview.reload':
        void api.preview.reload();
        break;
      case 'preview.devtools':
        void api.preview.toggleDevTools();
        break;
      case 'preview.inspect':
        if (preview && preview.inspect.kind !== 'off') {
          void api.preview.inspect(false);
          break;
        }
        if (!usable || !preview?.target) break;
        showDockTab('preview');
        setRunView('page');
        setInspectRequest((request) => request + 1);
        break;
      case 'settings.open':
        setSettingsOpen(true);
        break;
      case 'agent.new':
        if (defaultAgent) void newSession(defaultAgent.id);
        break;
      case 'agent.followUp':
        if (activeSession && canFollowUp(activeSession)) composeFollowUp(activeSession);
        break;
      case 'changes.toggle':
        if (usable) toggleDockTab('changes');
        break;
      case 'app.quitAndStop':
        void api.quitAndStopAll();
        break;
    }
  };

  const onCommand = useEffectEvent(run);
  /** Ctrl+Shift+C reaches the terminal as before unless inspecting can start or stop. */
  const inspectKeyActs = useEffectEvent(
    () => Boolean(usable && preview?.target) || (preview?.inspect.kind ?? 'off') !== 'off',
  );
  /** The session the notification named, or its workspace once that session is gone. */
  const onNotificationClicked = useEffectEvent(({ workspaceId, sessionId }: NotificationTarget) => {
    const session = allSessions.find(
      (candidate) => candidate.id === sessionId && candidate.workspaceId === workspaceId,
    );
    land({
      selection: { kind: 'workspace', id: workspaceId },
      ...(session && { sessionId: session.id }),
    });
  });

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
      if (command === 'preview.inspect' && !inspectKeyActs()) return;
      // A terminal's selection is copied with the same chord outside macOS.
      if (
        command === 'preview.inspect' &&
        platform !== 'darwin' &&
        event.target instanceof Element &&
        event.target.closest('[data-selection]')
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      onCommand(command);
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    const stopNativeCommands = api.onCommand((command) => {
      onCommand(command);
    });
    const stopNotificationClicks = api.onNotificationClicked((target) => {
      onNotificationClicked(target);
    });
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      stopNativeCommands();
      stopNotificationClicks();
    };
  }, [api]);

  const available = (command: PaletteCommandId): boolean => {
    switch (command) {
      case 'workspace.new':
        return projects.length > 0;
      case 'workspace.previous':
        return previous !== undefined;
      case 'terminal.new':
        return Boolean(usable);
      case 'terminal.close':
      case 'terminal.next':
      case 'terminal.previous':
      case 'terminal.focus':
        return workspaceSessions.length > 0;
      case 'request.next':
        return attending.docket.line.length > 0;
      case 'preview.reload':
      case 'preview.devtools':
        return Boolean(page);
      case 'preview.inspect':
        return Boolean(usable && preview?.target);
      case 'agent.followUp':
        return activeSession !== undefined && canFollowUp(activeSession);
      case 'app.quitAndStop':
        // A plain quit already stops everything else.
        return allSessions.some(
          (session) => session.persistent && session.status.kind === 'running',
        );
      default:
        return true;
    }
  };

  const contextual = (title: string, enabled: unknown, run: () => void) =>
    when(enabled, { id: title, title, run });

  const paletteCommands: PaletteCommand[] = [
    ...(Object.keys(commandTitles) as PaletteCommandId[]).filter(available).map((command) => ({
      id: command,
      title: commandTitles[command],
      shortcut: shortcutLabel(command),
      run: () => {
        run(command);
      },
    })),
    ...contextual(startInBackground, selection?.kind === 'new' && project && hasOtherWork, () => {
      setBackgroundRequest((request) => request + 1);
    }),
    ...agents.flatMap((agent) =>
      contextual(`New ${agent.name} session`, usable, () => void newSession(agent.id)),
    ),
    ...(workspace ? rowActions.workspace(workspace) : []).map(({ id, title, run: act }) => ({
      id: `workspace.${id}`,
      title,
      run: act,
    })),
    ...(activeSession ? rowActions.session(activeSession) : [])
      .filter(({ id }) => id === 'rename' || id === 'handoff')
      .map(({ id, title, run: act }) => ({ id: `terminal.${id}`, title, run: act })),
    ...(project ? rowActions.project(project) : [])
      .filter(({ id }) => id === 'forget')
      .map(({ id, title, run: act }) => ({ id: `project.${id}`, title, run: act })),
    ...contextual('Show files', usable, () => {
      toggleDockTab('files');
    }),
    ...contextual('Show browser', usable, () => {
      toggleDockTab('preview');
    }),
    ...contextual('Show terminal in dock', usable, () => {
      void openDockTerminal(true);
    }),
    ...contextual('Open an address in the browser', usable, () => {
      showDockTab('preview');
      setFocusAddress(true);
    }),
    ...contextual(runView === 'page' ? 'Show logs' : 'Show page', usable && page, () => {
      setRunView(runView === 'page' ? 'output' : 'page');
      showDockTab('preview');
    }),
    ...contextual(
      project?.recipe.kind === 'approved' ? 'Edit how it runs' : 'Set up how it runs',
      usable && project,
      () => {
        setRunSetupOpen(true);
      },
    ),
    { id: 'project.add', title: 'Add project', run: addProject },
    ...editorChoices(editors).map(({ id, title }) => ({
      id: `editor.${id}`,
      title,
      run: () => void chooseEditor(id),
    })),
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

  const addDialog = (
    <AddProject
      open={addingProject !== false}
      start={addingProject === false || addingProject === 'any' ? undefined : addingProject}
      onClose={() => {
        setAddingProject(false);
      }}
      onAdded={(project) => {
        // Closed now, not on the dialog's close event: the first project swaps the welcome
        // screen for the app, and a picker mounted there must not open again.
        setAddingProject(false);
        void added(project);
      }}
    />
  );

  const followUpBar = activeSession?.agent !== undefined &&
    hasScreen(activeSession) &&
    (followUps.composing(activeSession.id) || followUps.queue(activeSession.id).length > 0) && (
      <FollowUpBar
        key={activeSession.id}
        agent={agentName(activeSession.agent)}
        queue={followUps.queue(activeSession.id)}
        gate={followUps.gate(activeSession)}
        composing={followUps.composing(activeSession.id)}
        draft={followUps.draft(activeSession.id)}
        history={sentHistory.history(activeSession.workspaceId)}
        wantsFocus={followUpFocus === activeSession.id}
        onFocused={() => {
          setFollowUpFocus(undefined);
        }}
        editing={followUps.editing}
        onDraft={(text) => {
          followUps.setDraft(activeSession.id, text);
        }}
        onQueue={(text) => {
          followUps.add(activeSession.id, text);
        }}
        onEdit={followUps.setEditing}
        onReplace={(item, text) => {
          followUps.replace(activeSession.id, item, text);
        }}
        onRemove={(item) => {
          followUps.remove(activeSession.id, item);
        }}
        onClose={() => {
          followUps.compose(activeSession.id, false);
          focusTerminal();
        }}
      />
    );

  const handingOffWorkspace = workspaces.find(({ id }) => id === handingOff?.workspaceId);

  if (!catalog) return null;
  if (projects.length === 0) {
    return (
      <>
        <Welcome
          notice={notice}
          agents={agents}
          onOpenFolder={() => {
            void (async () => {
              const project = await attempt(api.workspaces.addProject());
              if (project) void added(project);
            })();
          }}
          onClone={() => {
            setAddingProject('clone');
          }}
          onCreate={() => {
            setAddingProject('new');
          }}
        />
        {palette}
        {addDialog}
      </>
    );
  }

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
            changes={changeSummaries}
            pullRequests={pullRequests}
            seen={seen}
            selection={selection}
            activeSessionId={activeId}
            dockedSessionIds={docked}
            onSelectWorkspace={selectWorkspace}
            onSelectSession={selectSession}
            actions={rowActions}
            menus={rowMenus}
            rename={{
              target: renaming.target,
              commit: commitRename,
              end: renaming.end,
            }}
            onAddProject={addProject}
            onOpenPalette={() => {
              setPaletteOpen(true);
            }}
            onOpenSettings={() => {
              setSettingsOpen(true);
            }}
          />
        </Panel>
        <Separator className={styles.separator} />
        <Panel id="terminal-panel" style={panelStyle} minSize={280}>
          <TerminalPane
            sessions={allSessions.filter((session) => !docked.has(session.id))}
            activeId={activeId}
            context={workspace?.name ?? project?.name}
            focusRequest={focusRequest}
            docket={attending.docket}
            seen={seen}
            onNext={attending.next}
            onFocusTerminal={focusTerminal}
            onOpenLink={(address) => void openLink(address)}
            sidebarCollapsed={sidebarCollapsed}
            previewCollapsed={Boolean(usable) && !dockShown}
            onNewTerminal={usable ? () => void newSession() : undefined}
            service={
              usable &&
              project && (
                <RunControl
                  project={project}
                  workspace={workspace}
                  preview={preview}
                  setupOpen={runSetupOpen}
                  onSetupOpenChange={setRunSetupOpen}
                  onRun={() => void runService(workspace)}
                  onStop={() => void actOn(workspace, 'stop')}
                  onRestart={() => void actOn(workspace, 'restart')}
                  onSetup={() => void actOn(workspace, 'setup')}
                  onOpenPage={() => void actOn(workspace, 'open-page')}
                  onShow={(view) => {
                    setRunView(view);
                    showDockTab('preview');
                  }}
                  onAskAgent={
                    runningAgents.length > 0
                      ? () => {
                          askAgentToSetUpRun(project);
                        }
                      : undefined
                  }
                />
              )
            }
            onShowSidebar={() => {
              moveSidebar('expand');
            }}
            onShowPreview={() => {
              wantDock(true);
            }}
            footer={followUpBar}
          >
            {workspace && activeSession && !hasScreen(activeSession) ? (
              // Keyed, so the next note never inherits focus from the Close that led to it.
              <PastSessionNote
                key={activeSession.id}
                session={activeSession}
                onClose={() => void closeSession(activeSession.id)}
                onResume={
                  usable && canResume(activeSession)
                    ? () =>
                        void startSession(workspace.id, { resume: activeSession.id }).then(
                          (started) => {
                            if (started) focusTerminal();
                          },
                        )
                    : undefined
                }
              >
                <WorkspaceNext
                  workspace={workspace}
                  agents={agents}
                  startLabel="Start a new session in this workspace"
                  onStart={(agent) => void newSession(agent)}
                  onRestore={() => void actOn(workspace, 'restore')}
                  onForget={() => void actOn(workspace, 'forget')}
                />
              </PastSessionNote>
            ) : selection?.kind === 'new' && project ? (
              <NewWorkspace
                key={project.id}
                project={project}
                agents={agents}
                defaultAgent={defaultAgent?.id}
                launch={settings.agentLaunch}
                onLaunchChange={(agentLaunch) => void changeSettings({ agentLaunch })}
                onCreated={(made, waited, task, attempt) =>
                  void created(made, waited, task, attempt)
                }
                onAbandonedFailure={creationFailed}
                onBackground={hasOtherWork ? leaveForm : undefined}
                backgroundRequest={backgroundRequest}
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
                  agents={
                    defaultAgent
                      ? [defaultAgent, ...agents.filter((agent) => agent !== defaultAgent)]
                      : agents
                  }
                  onStart={(agent) => void newSession(agent)}
                  onRestore={() => void actOn(workspace, 'restore')}
                  onForget={() => void actOn(workspace, 'forget')}
                />
              )
            )}
          </TerminalPane>
          {notice && (
            <p
              className={styles.notice}
              role={notice.tone === 'failure' ? 'alert' : 'status'}
              data-tone={notice.tone}
            >
              <span>{notice.text}</span>
              {notice.action && (
                <Button
                  // A press must not take the keyboard out of the terminal.
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                  onClick={(event) => {
                    // Reached by keyboard, the button holds it, and is about to go.
                    if (document.activeElement === event.currentTarget) focusTerminal();
                    notice.action?.run();
                  }}
                >
                  {notice.action.title}
                </Button>
              )}
            </p>
          )}
        </Panel>
        {/* Nothing to drag open beside a workspace that cannot use the dock. */}
        <Separator className={styles.separator} disabled={!usable} />
        <Panel
          id="preview-panel"
          style={panelStyle}
          panelRef={previewRef}
          defaultSize="42%"
          minSize={280}
          collapsible
          onResize={(size) => {
            // Only a workspace's dock carries the developer's wish; elsewhere it is put away.
            const open = size.inPixels > 0;
            if (usable && open !== dockWanted) wantDock(open);
          }}
        >
          {usable && (
            <RunPane
              key={workspace.id}
              project={project}
              workspace={workspace}
              preview={preview}
              view={runView}
              onViewChange={setRunView}
              tab={dockTab}
              onTabChange={(tab) => {
                if (tab === 'terminal') void openDockTerminal(false);
                else showDockTab(tab);
              }}
              terminalLine={
                dockedSession && hasScreen(dockedSession) ? dockedSession.title : undefined
              }
              terminal={
                dockedSession && hasScreen(dockedSession) ? (
                  <TerminalView
                    key={dockedSession.id}
                    sessionId={dockedSession.id}
                    shown={dockShown}
                    focusRequest={dockFocus}
                    focusOnShow={dockFocusOnShow}
                    onOpenLink={(address) => void openLink(address)}
                  />
                ) : (
                  <div className={styles.dockEmpty}>
                    <Button
                      onClick={() => {
                        void openDockTerminal(true);
                      }}
                    >
                      Open a terminal
                    </Button>
                  </div>
                )
              }
              changeSummary={changeSummaries[workspace.id]}
              focusAddress={focusAddress}
              onAddressFocused={clearFocusAddress}
              inspectRequest={inspectRequest}
              diffStyle={diffStyle}
              onDiffStyleChange={setDiffStyle}
              onRun={() => void runService(workspace)}
              onEditRun={() => {
                setRunSetupOpen(true);
              }}
              // A press on the native page reaches no element here, so it could not end a menu.
              overlay={
                paletteOpen ||
                runSetupOpen ||
                rowMenus.row ||
                deleting ||
                settingsOpen ||
                addingProject ||
                handingOff
                  ? 'partial'
                  : 'none'
              }
              onSendToAgent={sendToAgent}
              onFinish={(action) => {
                void actOn(workspace, action);
              }}
              onCollapse={() => {
                wantDock(false);
              }}
            />
          )}
        </Panel>
      </Group>
      {palette}
      {addDialog}
      <SettingsDialog
        open={settingsOpen}
        onClose={() => {
          setSettingsOpen(false);
          focusTerminal();
        }}
        settings={settings}
        onChange={changeSettings}
        agents={agents}
        onInstall={usable ? (agent) => void installAgent(agent) : undefined}
        onAgentsChanged={refreshAgents}
        editors={editors}
        onChooseEditor={(editor) => void chooseEditor(editor)}
      />
      {handingOff && handingOffWorkspace && (
        <HandOff
          key={handingOff.id}
          workspace={handingOffWorkspace}
          from={{
            id: handingOff.agent,
            name: handingOff.agent ? agentName(handingOff.agent) : handingOff.title,
          }}
          agents={agents}
          pr={pullRequests[handingOffWorkspace.id]}
          onSend={(agent, note) => void handOff(handingOff, agent, note)}
          onClose={() => {
            setHandingOff(null);
            focusTerminal();
          }}
        />
      )}
      <DeleteWorkspace
        target={deleting}
        onClose={() => {
          setDeleting(null);
        }}
        onDelete={async (target, discard) => {
          const result = await api.workspaces.delete(target.id, discard);
          setDeleting(null);
          setNotice(
            result.ok
              ? { tone: 'done', text: `Deleted ${target.name}. Its branch stays.` }
              : { tone: 'failure', text: result.error },
          );
        }}
      />
    </div>
  );
}
