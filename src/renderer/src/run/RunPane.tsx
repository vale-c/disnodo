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
import { useEffect, useMemo, useRef, useState } from 'react';
import { originOf } from '@shared/origin';
import type { CommandResult } from '@shared/ipc';
import { localAddress, type PreviewState, type ViewportFrame } from '@shared/preview';
import type {
  ChangeSummary,
  EnvironmentState,
  ProjectInfo,
  WorkspaceInfo,
} from '@shared/workspace';
import type { AgentFeedback } from '../terminal/useAgentFeedback';
import { shortcutLabel } from '../platform';
import { Button } from '../ui/Button';
import { Glyph } from '../ui/Glyph';
import { IconButton } from '../ui/IconButton';
import type { RowAction } from '../ui/RowMenu';
import menuStyles from '../ui/RowMenu.module.css';
import { useWorkspaceOutput } from '../workspace/useWorkspaceOutput';
import { serviceState } from '../workspace/workspace-row';
import { AddressBar } from './AddressBar';
import { InspectBar, InspectProblem } from './InspectBar';
import { EnvironmentDetail, RunNotice } from './EnvironmentDetail';
import { OutputView } from './OutputView';
import { PageErrors } from './PageErrors';
import { PreviewSurface, type Overlay } from './PreviewSurface';
import { isRunning, recipeNeedsReview, toolbarStatus, useElapsed } from './service-status';
import { TerminalServers, useTerminalServers } from './TerminalServers';
import { panelTabs, tabTitles, type PanelTab, type RunView } from './dock';
import { useViewport, ViewportMenu } from './ViewportMenu';
import styles from './RunPane.module.css';

interface RunPaneProps {
  readonly project: ProjectInfo | undefined;
  readonly workspace: WorkspaceInfo;
  readonly preview: PreviewState | null | undefined;
  readonly view: RunView;
  readonly onViewChange: (view: RunView) => void;
  readonly tab: PanelTab;
  readonly onTabChange: (tab: PanelTab) => void;
  readonly changeSummary: ChangeSummary | undefined;
  readonly diffStyle: DiffStyle;
  readonly onDiffStyleChange: (style: DiffStyle) => void;
  readonly onRun: () => void;
  readonly onEditRun: () => void;
  readonly overlay: Overlay;
  readonly onCollapse: () => void;
  readonly focusAddress: boolean;
  readonly onAddressFocused: () => void;
  /** Each increment starts inspecting once the page shows. */
  readonly inspectRequest: number;
  readonly feedback: AgentFeedback;
  readonly onFinish: (action: 'archive' | 'delete') => void;
}

export function RunPane(props: RunPaneProps) {
  const { project, workspace, preview, view, feedback } = props;
  const sendLabel = `Send to ${feedback.recipient ?? 'agent'}`;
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
  const [openFile, setOpenFile] = useState<string>();
  const [reveal, setReveal] = useState<string>();
  const elapsed = useElapsed('since' in environment ? environment.since : undefined);

  const waiting = pending !== undefined && pending === environment.phase;
  const recipe = project?.recipe;
  const approved = recipe?.kind === 'approved' ? recipe.recipe : undefined;
  const running = isRunning(environment);
  const page = environment.phase === 'running' ? environment.page : null;
  const recipeNeedsAttention = recipeNeedsReview(recipe);
  const { tab } = props;
  const browsing = Boolean(preview?.target);
  const showsPage = browsing && view === 'page' && tab === 'preview';
  const changes = useChanges(tab !== 'preview' ? workspace.id : undefined);
  const review = useReview(workspace.id);
  const current = changes.kind === 'ready' ? changes.value : undefined;
  const summary = current ?? props.changeSummary;
  const changed = useMemo(
    () => new Map(current?.files.map((file) => [file.path, file.status] as const)),
    [current],
  );
  const pageErrors = showsPage ? (preview?.errors ?? []) : [];
  const inspect = showsPage ? (preview?.inspect ?? off) : off;
  const inspectable = showsPage && !preview?.error;
  const previewApi = window.disnodo.preview;
  const servers = useTerminalServers(workspace.id, tab === 'preview' && !showsPage && !page);
  const [inspectError, setInspectError] = useState<string>();
  const startInspecting = async () => {
    const result = await previewApi.inspect(true);
    setInspectError(result.ok ? undefined : result.error);
  };
  const handledInspect = useRef(props.inspectRequest);
  useEffect(() => {
    if (props.inspectRequest === handledInspect.current || !inspectable) return;
    handledInspect.current = props.inspectRequest;
    void startInspecting();
  });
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
  // The error list closes itself, silently, when a new load clears it.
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
  const setup = () => void act(() => api.setup(workspace.id));

  const status = toolbarStatus({
    environment,
    page,
    preview,
    reviewing: recipeNeedsAttention,
    elapsed,
  });
  const service = serviceState(environment).glyph;
  const previewGlyph = recipeNeedsAttention
    ? 'attention'
    : service === 'idle'
      ? undefined
      : service;

  const more: RowAction[] = [];
  // An address entered by hand is not the service's page to open.
  if (page && originOf(preview?.url ?? page.url) === originOf(page.url)) {
    more.push({ id: 'open', title: 'Open in browser', run: () => void api.openPage(workspace.id) });
  }
  if (showsPage) {
    more.push({
      id: 'devtools',
      title: 'Browser developer tools',
      run: () => void previewApi.toggleDevTools(),
    });
  }

  return (
    <section className={`${styles.pane} panel-card`} aria-label="Dock">
      <header className={styles.toolbar}>
        <div
          className={styles.tabs}
          role="tablist"
          aria-label="Dock"
          onKeyDown={(event) => {
            const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
            if (step === 0) return;
            event.preventDefault();
            const at = panelTabs.indexOf(tab);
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
              tabIndex={tab === each ? 0 : -1}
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
              {each === 'changes' && summary && summary.fileCount > 0 && (
                <span className={styles.count}>{summary.fileCount}</span>
              )}
              {each === 'preview' && previewGlyph && (
                <Glyph state={previewGlyph} label={status.label} />
              )}
            </button>
          ))}
        </div>
        <span className={styles.spacer} />
        {tab === 'changes' && current && current.fileCount > 0 && (
          <>
            <span className={styles.changeSummary}>
              <LineCounts additions={current.additions} deletions={current.deletions} />
              <span className={styles.against}>vs {current.base}</span>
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
              sendLabel={sendLabel}
              onSend={(text) => feedback.send(text, 'the page’s errors')}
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
          <ShipBar workspace={workspace} onFinish={props.onFinish} />
          <ChangesView
            state={changes}
            diffStyle={props.diffStyle}
            review={review}
            reveal={reveal}
            onRevealed={() => {
              setReveal(undefined);
            }}
            sendLabel={sendLabel}
            onSend={feedback.send}
            onDiscard={async (path) => {
              const result = await api.discardFile(workspace.id, path);
              return result.ok ? undefined : result.error;
            }}
          />
        </>
      )}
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
              frame={frame}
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
                sendLabel={sendLabel}
                onSend={(text) => feedback.send(text, 'the element')}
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
              <RunNotice
                actions={
                  <Button onClick={recipeNeedsAttention ? props.onEditRun : props.onRun}>
                    {recipeNeedsAttention ? 'Review' : 'Run'}
                  </Button>
                }
              >
                {(recipeNeedsAttention || servers.length === 0) && (
                  <p className={styles.headline}>
                    {recipeNeedsAttention
                      ? `How ${project.name} runs changed`
                      : 'Nothing to show yet'}
                  </p>
                )}
                <p className={styles.detail}>
                  {recipeNeedsAttention
                    ? 'Review it before this task runs again.'
                    : servers.length === 0
                      ? `Type a server’s address in the bar above, or run this task’s own copy of ${project.name}.`
                      : `You can also type another address above, or run this task’s own copy of ${project.name}.`}
                </p>
              </RunNotice>
            ) : (
              <>
                <EnvironmentDetail
                  project={project}
                  workspace={workspace}
                  elapsed={elapsed}
                  waiting={waiting}
                  onStart={props.onRun}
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
