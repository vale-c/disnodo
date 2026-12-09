import { Menu } from '@base-ui/react/menu';
import { Popover } from '@base-ui/react/popover';
import { ChevronDown, Play, Square } from 'lucide-react';
import { useRef, useState } from 'react';
import type { PreviewState } from '@shared/preview';
import type { ProjectInfo, WorkspaceInfo } from '@shared/workspace';
import { Glyph } from '../ui/Glyph';
import menuStyles from '../ui/RowMenu.module.css';
import { workspaceActionTitle } from '../workspace/actions';
import { RecipeForm } from './RecipeForm';
import { isRunning } from './RunPane';
import { toolbarStatus, useElapsed } from './service-status';
import styles from './RunControl.module.css';

interface RunControlProps {
  readonly project: ProjectInfo;
  readonly workspace: WorkspaceInfo;
  readonly preview: PreviewState | null | undefined;
  /** How the project runs, open for review or a change beside this control. */
  readonly setupOpen: boolean;
  readonly onSetupOpenChange: (open: boolean) => void;
  readonly onRun: () => void;
  readonly onStop: () => void;
  readonly onRestart: () => void;
  readonly onSetup: () => void;
  readonly onOpenPage: () => void;
  /** Shows the browser in the dock, on the page or on the service's output. */
  readonly onShow: (view: 'page' | 'output') => void;
  /** Asks the workspace's agent to write the recipe; absent when no agent runs here. */
  readonly onAskAgent: (() => void) | undefined;
}

/**
 * The workspace's service, from the header: Run while nothing runs, and once something does,
 * where it is, with Stop beside it. Its menu holds the rest. Nothing here moves the keyboard
 * or the dock by itself: the service's progress shows in place.
 */
export function RunControl(props: RunControlProps) {
  const { project, workspace } = props;
  const anchor = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const environment = workspace.environment;
  const elapsed = useElapsed('since' in environment ? environment.since : undefined);
  const recipe = project.recipe;
  const approved = recipe.kind === 'approved' ? recipe.recipe : undefined;
  const needsReview = recipe.kind === 'invalid' || (recipe.kind === 'unapproved' && recipe.changed);
  const running = isRunning(environment);
  const page = environment.phase === 'running' ? environment.page : null;
  // A recipe that needs review is the one thing to do while nothing runs, whatever ran before.
  const status =
    needsReview && !running
      ? ({ glyph: 'attention', text: 'Recipe needs review', label: 'needs review' } as const)
      : toolbarStatus({
          environment,
          page,
          preview: props.preview,
          reviewing: needsReview,
          elapsed,
        });
  // Idle reads as the action itself; any other state reads as where the service is.
  const idle =
    environment.phase === 'idle' || (environment.phase === 'exited' && status.glyph === 'idle');

  const items = [
    ...(running ? [] : [{ id: 'run', title: workspaceActionTitle('start'), run: props.onRun }]),
    ...(environment.phase === 'running'
      ? [{ id: 'restart', title: workspaceActionTitle('restart'), run: props.onRestart }]
      : []),
    ...(running ? [{ id: 'stop', title: workspaceActionTitle('stop'), run: props.onStop }] : []),
    ...(page
      ? [{ id: 'open', title: workspaceActionTitle('open-page'), run: props.onOpenPage }]
      : []),
    ...(approved?.setup && !running
      ? [
          {
            id: 'setup',
            title: workspace.prepared ? 'Run setup again' : 'Run setup',
            run: props.onSetup,
          },
        ]
      : []),
    ...(environment.phase !== 'idle'
      ? [
          {
            id: 'output',
            title: 'Show output',
            run: () => {
              props.onShow('output');
            },
          },
        ]
      : []),
    {
      id: 'edit',
      title: approved ? 'Edit how it runs…' : 'Set up how it runs…',
      run: () => {
        props.onSetupOpenChange(true);
      },
    },
  ];

  return (
    <Popover.Root open={props.setupOpen} onOpenChange={props.onSetupOpenChange}>
      <div ref={anchor} className={styles.control} role="group" aria-label="Service">
        {idle && !needsReview ? (
          <button
            ref={main}
            type="button"
            className={styles.main}
            aria-label={workspaceActionTitle('start')}
            onClick={props.onRun}
            title={approved?.run ? `Run ${approved.run}` : `Set up how ${project.name} runs`}
          >
            <Play className={styles.play} aria-hidden />
            Run
          </button>
        ) : (
          <button
            ref={main}
            type="button"
            className={styles.main}
            data-mono={status.mono ? '' : undefined}
            title={needsReview && !running ? `Review how ${project.name} runs` : status.text}
            onClick={() => {
              if (needsReview && !running) props.onSetupOpenChange(true);
              else props.onShow('page');
            }}
          >
            <Glyph state={status.glyph} label={status.label} />
            <span className={styles.text}>{status.text}</span>
          </button>
        )}
        {running && (
          <button
            type="button"
            className={styles.part}
            aria-label={workspaceActionTitle('stop')}
            title={workspaceActionTitle('stop')}
            disabled={environment.phase === 'stopping'}
            onClick={props.onStop}
          >
            <Square className={styles.stop} aria-hidden />
          </button>
        )}
        <Menu.Root open={menuOpen} onOpenChange={setMenuOpen}>
          <Menu.Trigger className={styles.part} aria-label="More service actions">
            <ChevronDown className={styles.chevron} aria-hidden />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner className={menuStyles.positioner} align="end" sideOffset={4}>
              <Menu.Popup className={menuStyles.popup}>
                {items.map((item) => (
                  <Menu.Item key={item.id} className={menuStyles.item} onClick={item.run}>
                    {item.title}
                  </Menu.Item>
                ))}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
      <Popover.Portal>
        <Popover.Positioner
          className={styles.positioner}
          anchor={anchor}
          align="end"
          sideOffset={6}
          collisionPadding={8}
        >
          <Popover.Popup
            className={styles.popup}
            finalFocus={main}
            aria-label={`How ${project.name} runs`}
          >
            <RecipeForm
              key={`${project.id}:${project.recipeRevision ?? ''}:${recipe.kind}`}
              project={project}
              workspace={running ? undefined : workspace}
              onCancel={() => {
                props.onSetupOpenChange(false);
              }}
              onApproved={(start) => {
                props.onSetupOpenChange(false);
                if (start) props.onRun();
              }}
            />
            {props.onAskAgent && recipe.kind !== 'approved' && (
              <p className={styles.ask}>
                Not sure?{' '}
                <button
                  type="button"
                  className={styles.link}
                  onClick={() => {
                    props.onSetupOpenChange(false);
                    props.onAskAgent?.();
                  }}
                >
                  Ask the agent to set it up
                </button>
                . You review what it writes before anything runs.
              </p>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
