import { Menu } from '@base-ui/react/menu';
import {
  Columns2,
  Ellipsis,
  PanelRightClose,
  Rows2,
  ScrollText,
  SquareMousePointer,
} from 'lucide-react';
import { ChangesView, LineCounts, type DiffStyle } from '../changes/ChangesView';
import { useReview } from '../changes/review';
import { ShipBar } from '../changes/ShipBar';
import { useChanges } from '../changes/useChanges';
import { FilesView } from '../files/FilesView';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { exitedCleanly } from '@shared/attention';
import { originOf } from '@shared/origin';
import type { CommandResult } from '@shared/ipc';
import { localAddress, type PreviewState, type ViewportFrame } from '@shared/preview';
import type {
  ChangedFile,
  ChangeSummary,
  EnvironmentState,
  ProjectInfo,
  RecipeDraft,
  WorkspaceInfo,
} from '@shared/workspace';
import { shortcutLabel } from '../platform';
import { Button } from '../ui/Button';
import { Glyph, type GlyphState } from '../ui/Glyph';
import { IconButton } from '../ui/IconButton';
import menuStyles from '../ui/RowMenu.module.css';
import { useWorkspaceOutput } from '../workspace/useWorkspaceOutput';
import { serviceState } from '../workspace/workspace-row';
import { AddressBar } from './AddressBar';
import { InspectBar, InspectProblem } from './InspectBar';
import type { MissingTool } from '@shared/missing-tool';
import { MissingToolNote, missingFor } from './MissingToolNote';
import { OutputView } from './OutputView';
import { PageErrors } from './PageErrors';
import { PreviewSurface, type Overlay } from './PreviewSurface';
import { DockLauncher } from './DockLauncher';
import { toolbarStatus, useElapsed } from './service-status';
import { TerminalServers, useTerminalServers } from './TerminalServers';
import { panelTabs, tabTitles, type PanelTab } from './dock';
import { useViewport, ViewportMenu } from './ViewportMenu';
import styles from './RunPane.module.css';

export type RunView = 'page' | 'output';
interface RunPaneProps {
  readonly project: ProjectInfo | undefined;
  /** A workspace whose checkout is ready; the dock is not shown beside any other. */
  readonly workspace: WorkspaceInfo;
  readonly preview: PreviewState | null | undefined;
  readonly view: RunView;
  readonly onViewChange: (view: RunView) => void;
  /** Undefined until a view is chosen for this workspace: the dock then lists its tools. */
  readonly tab: PanelTab | undefined;
  readonly onTabChange: (tab: PanelTab) => void;
  /** The workspace's change counts, for the Changes tab before it is opened. */
  readonly changeSummary: ChangeSummary | undefined;
  readonly diffStyle: DiffStyle;
  readonly onDiffStyleChange: (style: DiffStyle) => void;
  /** Runs the workspace's service, or asks how it runs first; the header's Run does the same. */
  readonly onRun: () => void;
  /** Opens how the project runs, for review or a change. */
  readonly onEditRun: () => void;
  /** An overlay covers the pane; the native view must step aside for it. */
  readonly overlay: Overlay;
  readonly onCollapse: () => void;
  /** The developer asked to type an address; the address field takes the keyboard. */
  readonly focusAddress: boolean;
  readonly onAddressFocused: () => void;
  /** Counts requests to inspect the page; each new one starts inspecting once the page shows. */
  readonly inspectRequest: number;
  /**
   * Gives text to the workspace's agent, such as review comments or the page's errors; false when
   * no agent can take it. `subject` names it in the notice.
   */
  readonly onSendToAgent: (text: string, subject?: string) => Promise<boolean>;
  /** The dock's own shell, shown in its Terminal tab. */
  readonly terminal: ReactNode;
  /** What the Terminal tab holds, for the list of tools. */
  readonly terminalLine: string | undefined;
  /** Archive or delete the workspace, offered once its pull request merged. */
  readonly onFinish: (action: 'archive' | 'delete') => void;
}

/** After this long without a page, say why there is none yet. */
const pageHintAfterSeconds = 15;

/**
 * The dock beside the terminal: what the agent changed, the files it works in, and a browser
 * for the running application. The service that serves the page, its recipe and its output
 * stay with the browser, out of the way until they are wanted.
 */
export function RunPane(props: RunPaneProps) {
  const { project, workspace, preview, view } = props;
  const api = window.disnodo.workspaces;
  const environment = workspace.environment;
  const output = useWorkspaceOutput(workspace.id);
  const [pending, setPending] = useState<EnvironmentState['phase']>();
  const [error, setError] = useState<string>();
  const [menuOpen, setMenuOpen] = useState(false);
  const [viewportMenuOpen, setViewportMenuOpen] = useState(false);
  const [viewport, setViewport] = useViewport(workspace.id);
  const [frame, setFrame] = useState<ViewportFrame>();
  const [errorsOpen, setErrorsOpen] = useState(false);
  /** The file read in Files; kept while other tabs are shown. */
  const [openFile, setOpenFile] = useState<string>();
  /** A file Changes scrolls to once, asked for from Files. */
  const [reveal, setReveal] = useState<string>();
  const elapsed = useElapsed('since' in environment ? environment.since : undefined);

  // An action is pending until the environment moves or the command answers.
  const waiting = pending !== undefined && pending === environment.phase;
  const recipe = project?.recipe;
  const approved = recipe?.kind === 'approved' ? recipe.recipe : undefined;
  const running = isRunning(environment);
  const page = environment.phase === 'running' ? environment.page : null;
  // A recipe that changed since its approval, or cannot be read, asks for a look. One that was
  // never approved waits until the developer runs the workspace.
  const recipeNeedsAttention =
    recipe?.kind === 'invalid' || (recipe?.kind === 'unapproved' && recipe.changed);
  const { tab } = props;
  // Any page the browser loads shows: the service's, or a server the developer started.
  const browsing = Boolean(preview?.target);
  const showsPage = browsing && view === 'page' && tab === 'preview';
  // Read for the list of tools too, so it says what changed before Changes is opened.
  const changes = useChanges(tab !== 'preview' ? workspace.id : undefined);
  const review = useReview(workspace.id);
  const changed = useMemo(() => {
    const byPath = new Map<string, ChangedFile['status']>();
    if (changes.kind === 'ready') {
      for (const file of changes.changes.files) byPath.set(file.path, file.status);
    }
    return byPath;
  }, [changes]);
  const pageErrors = showsPage ? (preview?.errors ?? []) : [];
  const inspect = showsPage ? (preview?.inspect ?? off) : off;
  const inspectable = showsPage && !preview?.error;
  const previewApi = window.disnodo.preview;
  // What the workspace's terminals serve, while the browser has no page to show instead.
  const servers = useTerminalServers(workspace.id, tab === 'preview' && !showsPage && !page);
  const [inspectError, setInspectError] = useState<string>();
  const startInspecting = async () => {
    const result = await previewApi.inspect(true);
    setInspectError(result.ok ? undefined : result.error);
  };
  // A request made from elsewhere is acted on once the page shows here.
  const handledInspect = useRef(props.inspectRequest);
  useEffect(() => {
    if (props.inspectRequest === handledInspect.current || !inspectable) return;
    handledInspect.current = props.inspectRequest;
    void startInspecting();
  });
  // Inspecting ends with the page leaving the pane, or the pane itself.
  const inspecting = (preview?.inspect.kind ?? 'off') !== 'off';
  useEffect(() => {
    if (inspecting && !showsPage) void previewApi.inspect(false);
  }, [inspecting, showsPage, previewApi]);
  useEffect(
    () => () => {
      void previewApi.inspect(false);
    },
    [previewApi],
  );
  // The error list closes itself when a new load clears it, without saying so.
  const overlay: Overlay =
    props.overlay === 'none' &&
    (menuOpen || viewportMenuOpen || (errorsOpen && pageErrors.length > 0))
      ? 'partial'
      : props.overlay;

  const act = async (command: () => Promise<CommandResult<unknown>>) => {
    setPending(environment.phase);
    setError(undefined);
    const result = await command();
    setPending(undefined);
    if (!result.ok) setError(result.error);
  };
  const stop = () => void act(() => api.stop(workspace.id));
  const setup = () => void act(() => api.setup(workspace.id));

  // A recipe nobody has set up yet is not a problem to flag: only one that changed reads as
  // needing review.
  const status = toolbarStatus({
    environment,
    page,
    preview,
    reviewing: recipeNeedsAttention,
    elapsed,
  });
  const fileCount =
    changes.kind === 'ready' ? changes.changes.fileCount : props.changeSummary?.fileCount;
  // The preview's tab carries the service's state, so it reads from any tab.
  const previewGlyph: GlyphState | undefined = recipeNeedsAttention
    ? 'attention'
    : environment.phase === 'idle' || (environment.phase === 'exited' && status.glyph === 'idle')
      ? undefined
      : serviceState(environment).glyph;

  const more = [
    // Opens the service's page; an address entered by hand is not the service's to open.
    ...(page && originOf(preview?.url ?? page.url) === originOf(page.url)
      ? [
          {
            id: 'open',
            title: 'Open in browser',
            run: () => void api.openPage(workspace.id),
          },
        ]
      : []),
    ...(showsPage
      ? [
          {
            id: 'devtools',
            title: 'Browser developer tools',
            run: () => void window.disnodo.preview.toggleDevTools(),
          },
        ]
      : []),
  ];

  return (
    <section className={`${styles.pane} panel-card`} aria-label="Workspace panel">
      <header className={styles.toolbar}>
        <div
          className={styles.tabs}
          role="tablist"
          aria-label="Workspace panel"
          onKeyDown={(event) => {
            // Arrows move along the tabs and show each, as a tab list does.
            const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
            if (step === 0) return;
            event.preventDefault();
            const at = tab ? panelTabs.indexOf(tab) : step > 0 ? -1 : 0;
            const next = panelTabs[(at + step + panelTabs.length) % panelTabs.length];
            if (!next) return;
            props.onTabChange(next);
            event.currentTarget.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus();
          }}
        >
          {panelTabs.map((each) => (
            <button
              key={each}
              type="button"
              role="tab"
              data-tab={each}
              className={styles.tab}
              aria-selected={tab === each}
              // One stop in the tab order: the shown tab, or the first while none is.
              tabIndex={tab === each || (!tab && each === panelTabs[0]) ? 0 : -1}
              title={
                each === 'changes'
                  ? `Changes (${shortcutLabel('changes.toggle')})`
                  : tabTitles[each]
              }
              onClick={() => {
                props.onTabChange(each);
              }}
            >
              {tabTitles[each]}
              {each === 'changes' && fileCount !== undefined && fileCount > 0 && (
                <span className={styles.count}>{fileCount}</span>
              )}
              {each === 'preview' && previewGlyph && (
                <Glyph state={previewGlyph} label={status.label} />
              )}
            </button>
          ))}
        </div>
        <span className={styles.spacer} />
        {tab === 'changes' && changes.kind === 'ready' && changes.changes.fileCount > 0 && (
          <>
            <span className={styles.changeSummary}>
              <LineCounts
                additions={changes.changes.additions}
                deletions={changes.changes.deletions}
              />
              <span className={styles.against}>vs {changes.changes.base}</span>
            </span>
            <IconButton
              label={props.diffStyle === 'unified' ? 'Show side by side' : 'Show unified'}
              onClick={() => {
                props.onDiffStyleChange(props.diffStyle === 'unified' ? 'split' : 'unified');
              }}
            >
              {props.diffStyle === 'unified' ? <Columns2 /> : <Rows2 />}
            </IconButton>
          </>
        )}
        <IconButton
          label="Hide dock"
          shortcut={shortcutLabel('preview.toggle')}
          onClick={props.onCollapse}
        >
          <PanelRightClose />
        </IconButton>
      </header>

      {tab === undefined && (
        <DockLauncher
          workspace={workspace}
          changes={changes.kind === 'ready' ? changes.changes : props.changeSummary}
          browser={status}
          terminal={props.terminalLine}
          onOpen={props.onTabChange}
        />
      )}

      {tab === 'preview' && (
        <div className={styles.addressBar}>
          <AddressBar
            preview={preview}
            status={status}
            focusRequested={props.focusAddress}
            onFocused={props.onAddressFocused}
            onOpen={() => {
              props.onViewChange('page');
            }}
          />
          {showsPage && (
            <ViewportMenu
              viewport={viewport}
              frame={frame}
              onChange={setViewport}
              onOpenChange={setViewportMenuOpen}
            />
          )}
          {inspectable && (
            <IconButton
              label={inspect.kind === 'off' ? 'Inspect an element' : 'Stop inspecting'}
              shortcut={shortcutLabel('preview.inspect')}
              aria-pressed={inspect.kind !== 'off'}
              onClick={() => {
                if (inspect.kind === 'off') void startInspecting();
                else void previewApi.inspect(false);
              }}
            >
              <SquareMousePointer />
            </IconButton>
          )}
          {pageErrors.length > 0 && (
            <PageErrors
              url={preview?.url ?? preview?.target ?? ''}
              errors={pageErrors}
              onSend={(text) => props.onSendToAgent(text, 'the page’s errors')}
              onOpenChange={setErrorsOpen}
            />
          )}
          {browsing && (
            <IconButton
              label={view === 'page' ? 'Show logs' : 'Show page'}
              aria-pressed={view === 'output'}
              onClick={() => {
                props.onViewChange(view === 'page' ? 'output' : 'page');
              }}
            >
              <ScrollText />
            </IconButton>
          )}
          {more.length > 0 && (
            <Menu.Root open={menuOpen} onOpenChange={setMenuOpen}>
              <Menu.Trigger
                render={
                  <IconButton label="More browser actions">
                    <Ellipsis />
                  </IconButton>
                }
              />
              <Menu.Portal>
                <Menu.Positioner className={menuStyles.positioner} align="end" sideOffset={4}>
                  <Menu.Popup className={menuStyles.popup}>
                    {more.map((action) => (
                      <Menu.Item key={action.id} className={menuStyles.item} onClick={action.run}>
                        {action.title}
                      </Menu.Item>
                    ))}
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
          )}
        </div>
      )}

      {tab === 'changes' && (
        <>
          <ShipBar
            workspace={workspace}
            onFinish={props.onFinish}
            onSendToAgent={props.onSendToAgent}
          />
          <ChangesView
            state={changes}
            diffStyle={props.diffStyle}
            review={review}
            reveal={reveal}
            onRevealed={() => {
              setReveal(undefined);
            }}
            onSend={(text) => props.onSendToAgent(text)}
            onDiscard={async (path) => {
              const result = await api.discardFile(workspace.id, path);
              return result.ok ? undefined : result.error;
            }}
          />
        </>
      )}
      {tab === 'terminal' && <div className={styles.terminal}>{props.terminal}</div>}
      {tab === 'files' && (
        <FilesView
          workspaceId={workspace.id}
          changed={changed}
          open={openFile}
          onOpen={setOpenFile}
          onShowChange={(path) => {
            setReveal(path);
            props.onTabChange('changes');
          }}
        />
      )}
      {tab === 'preview' &&
        (showsPage ? (
          <>
            <PreviewSurface
              state={preview}
              overlay={overlay}
              viewport={viewport}
              onFrame={setFrame}
              onShowOutput={() => {
                props.onViewChange('output');
              }}
            />
            {inspect.kind === 'off' && inspectError && (
              <InspectProblem
                message={inspectError}
                onDismiss={() => {
                  setInspectError(undefined);
                }}
              />
            )}
            {inspect.kind !== 'off' && (
              <InspectBar
                state={inspect}
                viewport={viewport}
                onSend={(text) => props.onSendToAgent(text, 'the element')}
              />
            )}
          </>
        ) : (
          <div className={styles.body}>
            <TerminalServers
              servers={servers}
              onOpen={(address) => {
                props.onViewChange('page');
                void previewApi.open(localAddress(address) ?? address);
              }}
            />
            {!project ? null : !running && !approved ? (
              <div className={styles.status}>
                {(recipeNeedsAttention || servers.length === 0) && (
                  <p className={styles.headline}>
                    {recipeNeedsAttention
                      ? `How ${project.name} runs changed`
                      : 'Nothing to show yet'}
                  </p>
                )}
                <p className={styles.detail}>
                  {recipeNeedsAttention
                    ? 'Review it before this workspace runs again.'
                    : servers.length === 0
                      ? `Type a server’s address in the bar above, or run this workspace’s own copy of ${project.name}.`
                      : `You can also type another address above, or run this workspace’s own copy of ${project.name}.`}
                </p>
                <div className={styles.actions}>
                  <Button onClick={recipeNeedsAttention ? props.onEditRun : props.onRun}>
                    {recipeNeedsAttention ? 'Review' : 'Run'}
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <EnvironmentDetail
                  project={project}
                  workspace={workspace}
                  environment={environment}
                  recipe={approved}
                  elapsed={elapsed}
                  waiting={waiting}
                  onStart={props.onRun}
                  onStop={stop}
                  onSetup={setup}
                  onEditRun={props.onEditRun}
                />
                {error && (
                  <p className={styles.error} role="alert">
                    {error}
                  </p>
                )}
                <OutputView text={output} />
              </>
            )}
          </div>
        ))}
    </section>
  );
}

const off = { kind: 'off' } as const;

export function isRunning(environment: EnvironmentState): boolean {
  return (
    environment.phase === 'setting-up' ||
    environment.phase === 'running' ||
    environment.phase === 'stopping'
  );
}

interface EnvironmentDetailProps {
  readonly project: ProjectInfo | undefined;
  readonly workspace: WorkspaceInfo;
  readonly environment: EnvironmentState;
  readonly recipe: RecipeDraft | undefined;
  readonly elapsed: number;
  readonly waiting: boolean;
  readonly onStart: () => void;
  readonly onStop: () => void;
  readonly onSetup: () => void;
  readonly onEditRun: () => void;
}

/** What the environment is doing, in a sentence, and the action that moves it on. */
function EnvironmentDetail({
  project,
  workspace,
  environment,
  recipe,
  elapsed,
  waiting,
  onStart,
  onStop,
  onSetup,
  onEditRun,
}: EnvironmentDetailProps) {
  const port = workspace.ports[0];
  const edit = (
    <Button variant="quiet" disabled={waiting} onClick={onEditRun}>
      Edit how it runs
    </Button>
  );
  const startButton = (label: string) => (
    <Button variant="primary" disabled={waiting} onClick={onStart}>
      {label}
    </Button>
  );

  switch (environment.phase) {
    case 'idle': {
      if (!recipe) return null;
      const missing = missingFor(project?.missingPackageManager, recipe);
      return (
        <div className={styles.status}>
          <RecipeSummary recipe={recipe} />
          {missing && <MissingToolNote tool={missing} />}
          <p className={styles.detail}>
            {!recipe.run
              ? 'The recipe has no run command, so nothing serves a page.'
              : workspace.prepared || !recipe.setup
                ? `Starts the service on port ${port}.`
                : `Runs setup first, then starts the service on port ${port}.`}
          </p>
          <div className={styles.actions}>
            {recipe.run
              ? startButton('Run')
              : !workspace.prepared &&
                recipe.setup && (
                  <Button variant="primary" disabled={waiting} onClick={onSetup}>
                    Run setup
                  </Button>
                )}
            {edit}
          </div>
        </div>
      );
    }
    case 'setting-up':
    case 'stopping':
      return null;
    case 'setup-failed':
      return (
        <div className={styles.status}>
          {environment.missing ? (
            <MissingToolNote tool={explained(environment.missing, project)} />
          ) : (
            <p className={styles.detail}>
              {environment.exit
                ? `Setup exited with ${describeExit(environment.exit)}.`
                : 'Setup could not copy the recipe’s files.'}
            </p>
          )}
          <div className={styles.actions}>
            {startButton('Retry')}
            {edit}
          </div>
        </div>
      );
    case 'running':
      return !environment.page && elapsed >= pageHintAfterSeconds ? (
        <div className={styles.status}>
          <p className={styles.detail}>
            No process this service started answers HTTP yet. The page appears as soon as one does.
          </p>
        </div>
      ) : null;
    case 'exited':
      return (
        <div className={styles.status}>
          {environment.missing ? (
            <MissingToolNote tool={explained(environment.missing, project)} />
          ) : (
            <p className={styles.detail}>
              {exitedCleanly(environment.exit)
                ? 'The service exited.'
                : `The service exited with ${describeExit(environment.exit)}.`}
            </p>
          )}
          <div className={styles.actions}>
            {startButton('Run again')}
            {edit}
          </div>
        </div>
      );
    case 'port-conflict':
      return (
        <div className={styles.status}>
          <p className={styles.detail}>
            Another program is using {portList(environment.ports)}. Stop it, then run again.
          </p>
          <div className={styles.actions}>{startButton('Run')}</div>
        </div>
      );
    case 'ports-still-bound':
      return (
        <div className={styles.status}>
          <p className={styles.detail}>
            The service stopped, but processes it left behind still hold{' '}
            {portList(environment.ports)}.
          </p>
          <div className={styles.actions}>
            <Button disabled={waiting} onClick={onStop}>
              Check again
            </Button>
          </div>
        </div>
      );
  }
}

/** The project's own account of a missing package manager says why it is wanted. */
function explained(missing: MissingTool, project: ProjectInfo | undefined): MissingTool {
  const known = project?.missingPackageManager;
  return known?.command === missing.command ? known : missing;
}

function RecipeSummary({ recipe }: { readonly recipe: RecipeDraft }) {
  return (
    <dl className={styles.summary}>
      <dt>Setup</dt>
      <dd>{recipe.setup || <span className={styles.none}>none</span>}</dd>
      <dt>Run</dt>
      <dd>{recipe.run || <span className={styles.none}>none</span>}</dd>
      {recipe.files.length > 0 && (
        <>
          <dt>Files</dt>
          <dd>{recipe.files.join(', ')}</dd>
        </>
      )}
    </dl>
  );
}

function describeExit(exit: { code: number | null; signal: string | null }): string {
  return exit.signal ?? `code ${exit.code ?? 'unknown'}`;
}

function portList(ports: readonly number[]): string {
  return ports.length === 1 ? `port ${ports[0]}` : `ports ${ports.join(', ')}`;
}
