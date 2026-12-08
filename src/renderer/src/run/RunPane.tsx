import {
  AppWindow,
  Bug,
  Columns2,
  PanelRightClose,
  Play,
  RotateCw,
  Rows2,
  ScrollText,
  Square,
} from 'lucide-react';
import { ChangesView, LineCounts, type DiffStyle } from '../changes/ChangesView';
import { useReview } from '../changes/review';
import { ShipBar } from '../changes/ShipBar';
import { useChanges } from '../changes/useChanges';
import { useEffect, useState } from 'react';
import { exitedCleanly } from '@shared/attention';
import type { CommandResult } from '@shared/ipc';
import type { PreviewState } from '@shared/preview';
import type { EnvironmentState, ProjectInfo, RecipeDraft, WorkspaceInfo } from '@shared/workspace';
import { shortcutLabel } from '../platform';
import { Button } from '../ui/Button';
import { Glyph, type GlyphState } from '../ui/Glyph';
import { IconButton } from '../ui/IconButton';
import { useWorkspaceOutput } from '../workspace/useWorkspaceOutput';
import { serviceState } from '../workspace/workspace-row';
import { OutputView } from './OutputView';
import { PreviewSurface, type Overlay } from './PreviewSurface';
import { RecipeForm } from './RecipeForm';
import styles from './RunPane.module.css';

export type RunView = 'page' | 'output';
/** What the pane is for: running the work, or reviewing what changed. */
export type RunTab = 'run' | 'changes';

interface RunPaneProps {
  readonly project: ProjectInfo | undefined;
  /** Undefined while a workspace is being named. */
  readonly workspace: WorkspaceInfo | undefined;
  readonly preview: PreviewState | null | undefined;
  readonly view: RunView;
  readonly onViewChange: (view: RunView) => void;
  readonly tab: RunTab;
  readonly onTabChange: (tab: RunTab) => void;
  readonly diffStyle: DiffStyle;
  readonly onDiffStyleChange: (style: DiffStyle) => void;
  readonly editingRecipe: boolean;
  readonly onEditRecipe: (editing: boolean) => void;
  /** An overlay covers the pane; the native view must step aside for it. */
  readonly overlay: Overlay;
  readonly onCollapse: () => void;
  /** Gives review comments to the workspace's agent; false when no agent can take them. */
  readonly onSendReview: (text: string) => boolean;
  /** Archive or delete the workspace, offered once its pull request merged. */
  readonly onFinish: (action: 'archive' | 'delete') => void;
}

/** After this long without a page, say why there is none yet. */
const pageHintAfterSeconds = 15;

/**
 * The workspace's running application: its page once the service serves
 * one, and until then what the environment is doing and what to do next.
 */
export function RunPane(props: RunPaneProps) {
  const { project, workspace, preview, view, editingRecipe, overlay } = props;
  const api = window.disnodo.workspaces;
  const environment = workspace?.environment ?? idle;
  const output = useWorkspaceOutput(workspace?.id);
  const [pending, setPending] = useState<EnvironmentState['phase']>();
  const [error, setError] = useState<string>();
  const elapsed = useElapsed('since' in environment ? environment.since : undefined);

  // An action is pending until the environment moves or the command answers.
  const waiting = pending !== undefined && pending === environment.phase;
  const usable = workspace && !workspace.archived && workspace.checkout.kind === 'ready';
  const recipe = project?.recipe;
  const approved = recipe?.kind === 'approved' ? recipe.recipe : undefined;
  const running = isRunning(environment);
  const page = environment.phase === 'running' ? environment.page : null;
  const reviewing =
    project !== undefined && !running && (editingRecipe || recipe?.kind !== 'approved');
  const reviewingChanges = props.tab === 'changes' && Boolean(usable);
  const showsPage = Boolean(page) && view === 'page' && !reviewing && !reviewingChanges;
  const changes = useChanges(reviewingChanges ? workspace?.id : undefined);
  const review = useReview(workspace?.id);

  const act = async (command: () => Promise<CommandResult<unknown>>) => {
    setPending(environment.phase);
    setError(undefined);
    const result = await command();
    setPending(undefined);
    if (!result.ok) setError(result.error);
  };
  const start = () => workspace && void act(() => api.start(workspace.id));
  const stop = () => workspace && void act(() => api.stop(workspace.id));
  const setup = () => workspace && void act(() => api.setup(workspace.id));

  const status = toolbarStatus({ workspace, environment, page, preview, reviewing, elapsed });

  return (
    <section className={`${styles.pane} panel-card`} aria-label="Run">
      <header className={styles.toolbar}>
        {usable && (
          <div className={styles.tabs} role="tablist" aria-label="Run pane">
            {(['run', 'changes'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                className={styles.tab}
                aria-selected={props.tab === tab}
                title={tab === 'changes' ? `Changes (${shortcutLabel('changes.toggle')})` : 'Run'}
                onClick={() => {
                  props.onTabChange(tab);
                }}
              >
                {tab === 'run' ? 'Run' : 'Changes'}
              </button>
            ))}
          </div>
        )}
        {reviewingChanges ? (
          <>
            <span className={styles.changeSummary}>
              {changes.kind === 'ready' && (
                <>
                  <span>
                    {changes.changes.fileCount === 0
                      ? 'No changes'
                      : `${changes.changes.fileCount} ${changes.changes.fileCount === 1 ? 'file' : 'files'}`}
                  </span>
                  <LineCounts
                    additions={changes.changes.additions}
                    deletions={changes.changes.deletions}
                  />
                  <span className={styles.against}>vs {changes.changes.base}</span>
                </>
              )}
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
        ) : (
          <>
            <Glyph state={status.glyph} label={status.label} />
            <span
              className={styles.address}
              data-mono={status.mono ? '' : undefined}
              title={status.text}
            >
              {status.text}
            </span>
            {page && !reviewing && (
              <IconButton
                label={view === 'page' ? 'Show output' : 'Show page'}
                aria-pressed={view === 'output'}
                onClick={() => {
                  props.onViewChange(view === 'page' ? 'output' : 'page');
                }}
              >
                {view === 'page' ? <ScrollText /> : <AppWindow />}
              </IconButton>
            )}
            {showsPage && (
              <>
                <IconButton
                  label="Reload preview"
                  shortcut={shortcutLabel('preview.reload')}
                  onClick={() => void window.disnodo.preview.reload()}
                >
                  <RotateCw />
                </IconButton>
                <IconButton
                  label="Preview developer tools"
                  onClick={() => void window.disnodo.preview.toggleDevTools()}
                >
                  <Bug />
                </IconButton>
              </>
            )}
            {usable &&
              (running ? (
                <IconButton
                  label="Stop service"
                  disabled={waiting || environment.phase === 'stopping'}
                  onClick={stop}
                >
                  <Square />
                </IconButton>
              ) : (
                <IconButton
                  label="Start service"
                  disabled={waiting || !approved?.run}
                  onClick={start}
                >
                  <Play />
                </IconButton>
              ))}
          </>
        )}
        <IconButton
          label="Hide run pane"
          shortcut={shortcutLabel('preview.toggle')}
          onClick={props.onCollapse}
        >
          <PanelRightClose />
        </IconButton>
      </header>

      {reviewingChanges && workspace && <ShipBar workspace={workspace} onFinish={props.onFinish} />}
      {reviewingChanges ? (
        <ChangesView
          state={changes}
          diffStyle={props.diffStyle}
          review={review}
          onSend={props.onSendReview}
          onDiscard={async (path) => {
            if (!workspace) return 'No workspace';
            const result = await api.discardFile(workspace.id, path);
            return result.ok ? undefined : result.error;
          }}
        />
      ) : showsPage ? (
        <PreviewSurface state={preview} overlay={overlay} />
      ) : (
        <div className={styles.body}>
          {!project ? null : workspace && !usable ? (
            <p className={styles.quiet}>Nothing runs in this workspace.</p>
          ) : reviewing ? (
            <RecipeForm
              key={`${project.id}:${project.recipeRevision ?? ''}:${recipe?.kind ?? ''}`}
              project={project}
              workspace={workspace}
              onCancel={
                recipe?.kind === 'approved'
                  ? () => {
                      props.onEditRecipe(false);
                    }
                  : undefined
              }
              onApproved={(startNow) => {
                props.onEditRecipe(false);
                if (startNow) start();
              }}
            />
          ) : !workspace ? (
            approved && (
              <div className={styles.status}>
                <p className={styles.detail}>Each new workspace in {project.name} runs:</p>
                <RecipeSummary recipe={approved} />
                <div className={styles.actions}>
                  <Button
                    variant="quiet"
                    onClick={() => {
                      props.onEditRecipe(true);
                    }}
                  >
                    Edit recipe
                  </Button>
                </div>
              </div>
            )
          ) : (
            <>
              <EnvironmentDetail
                workspace={workspace}
                environment={environment}
                recipe={approved}
                elapsed={elapsed}
                waiting={waiting}
                onStart={start}
                onStop={stop}
                onSetup={setup}
                onEditRecipe={() => {
                  props.onEditRecipe(true);
                }}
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
      )}
    </section>
  );
}

const idle: EnvironmentState = { phase: 'idle' };

export function isRunning(environment: EnvironmentState): boolean {
  return (
    environment.phase === 'setting-up' ||
    environment.phase === 'running' ||
    environment.phase === 'stopping'
  );
}

interface EnvironmentDetailProps {
  readonly workspace: WorkspaceInfo;
  readonly environment: EnvironmentState;
  readonly recipe: RecipeDraft | undefined;
  readonly elapsed: number;
  readonly waiting: boolean;
  readonly onStart: () => void;
  readonly onStop: () => void;
  readonly onSetup: () => void;
  readonly onEditRecipe: () => void;
}

/** What the environment is doing, in a sentence, and the action that moves it on. */
function EnvironmentDetail({
  workspace,
  environment,
  recipe,
  elapsed,
  waiting,
  onStart,
  onStop,
  onSetup,
  onEditRecipe,
}: EnvironmentDetailProps) {
  const port = workspace.ports[0];
  const edit = (
    <Button variant="quiet" disabled={waiting} onClick={onEditRecipe}>
      Edit recipe
    </Button>
  );
  const startButton = (label: string) => (
    <Button variant="primary" disabled={waiting} onClick={onStart}>
      {label}
    </Button>
  );

  switch (environment.phase) {
    case 'idle':
      if (!recipe) return null;
      return (
        <div className={styles.status}>
          <RecipeSummary recipe={recipe} />
          <p className={styles.detail}>
            {!recipe.run
              ? 'The recipe has no run command, so nothing serves a page.'
              : workspace.prepared || !recipe.setup
                ? `Starts the service on port ${port}.`
                : `Runs setup first, then starts the service on port ${port}.`}
          </p>
          <div className={styles.actions}>
            {recipe.run
              ? startButton('Start')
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
    case 'setting-up':
    case 'stopping':
      return null;
    case 'setup-failed':
      return (
        <div className={styles.status}>
          <p className={styles.detail}>
            {environment.exit
              ? `Setup exited with ${describeExit(environment.exit)}.`
              : 'Setup could not copy the recipe’s files.'}
          </p>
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
          <p className={styles.detail}>
            {exitedCleanly(environment.exit)
              ? 'The service exited.'
              : `The service exited with ${describeExit(environment.exit)}.`}
          </p>
          <div className={styles.actions}>
            {startButton('Start again')}
            {edit}
          </div>
        </div>
      );
    case 'port-conflict':
      return (
        <div className={styles.status}>
          <p className={styles.detail}>
            Another program is using {portList(environment.ports)}. Stop it, then start again.
          </p>
          <div className={styles.actions}>{startButton('Start')}</div>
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

interface ToolbarStatus {
  readonly glyph: GlyphState;
  readonly text: string;
  /** Accessible name for the glyph. */
  readonly label: string;
  readonly mono?: boolean;
}

function toolbarStatus({
  workspace,
  environment,
  page,
  preview,
  reviewing,
  elapsed,
}: {
  workspace: WorkspaceInfo | undefined;
  environment: EnvironmentState;
  page: { url: string } | null;
  preview: PreviewState | null | undefined;
  reviewing: boolean;
  elapsed: number;
}): ToolbarStatus {
  if (!workspace) {
    return reviewing
      ? { glyph: 'attention', text: 'Recipe needs review', label: 'needs review' }
      : { glyph: 'idle', text: 'Not running', label: 'not running' };
  }
  if (workspace.archived) return { glyph: 'idle', text: 'Archived', label: 'archived' };
  switch (workspace.checkout.kind) {
    case 'missing':
      return { glyph: 'unknown', text: 'Folder missing', label: 'missing' };
    case 'incomplete':
      return { glyph: 'unknown', text: 'Creation interrupted', label: 'interrupted' };
    case 'unknown':
      return { glyph: 'unknown', text: 'Not checked yet', label: 'not checked' };
    case 'ready':
      break;
  }
  const { glyph } = serviceState(environment);
  if (page) {
    if (preview?.error)
      return { glyph: 'failure', text: displayUrl(page.url), label: 'failed to load', mono: true };
    const url = preview?.url ?? page.url;
    return {
      glyph: preview?.loading ? 'active' : 'live',
      text: displayUrl(url),
      label: 'running',
      mono: true,
    };
  }
  const seconds = ` · ${elapsed}s`;
  switch (environment.phase) {
    case 'idle':
      return reviewing
        ? { glyph: 'attention', text: 'Recipe needs review', label: 'needs review' }
        : { glyph, text: 'Not running', label: 'not running' };
    case 'setting-up':
      return { glyph, text: `Setting up${seconds}`, label: 'setting up' };
    case 'setup-failed':
      return { glyph, text: 'Setup failed', label: 'setup failed' };
    case 'running':
      return { glyph, text: `Waiting for a page${seconds}`, label: 'starting' };
    case 'stopping':
      return { glyph, text: 'Stopping', label: 'stopping' };
    case 'exited':
      return { glyph, text: 'Exited', label: 'exited' };
    case 'port-conflict':
      return { glyph, text: 'Ports in use', label: 'ports in use' };
    case 'ports-still-bound':
      return { glyph, text: 'Ports still held', label: 'ports held' };
  }
}

/** "localhost:5173/settings" from a full URL. */
function displayUrl(url: string): string {
  const parsed = new URL(url);
  const path = parsed.pathname === '/' ? '' : parsed.pathname;
  return `${parsed.host}${path}${parsed.search}`;
}

/** Whole seconds since `since`, ticking while it is set. */
function useElapsed(since: number | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === undefined) return;
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1_000);
    return () => {
      clearInterval(timer);
    };
  }, [since]);
  return since === undefined ? 0 : Math.max(0, Math.floor((now - since) / 1_000));
}
