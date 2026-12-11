import { exitedCleanly } from '@shared/attention';
import type { MissingTool } from '@shared/missing-tool';
import type { ProjectInfo, RecipeDraft, WorkspaceInfo } from '@shared/workspace';
import type { ReactNode } from 'react';
import { Button } from '../ui/Button';
import { MissingToolNote, missingFor } from './MissingToolNote';
import styles from './RunPane.module.css';

const pageHintAfterSeconds = 15;

interface EnvironmentDetailProps {
  readonly project: ProjectInfo;
  readonly workspace: WorkspaceInfo;
  readonly elapsed: number;
  readonly waiting: boolean;
  readonly onStart: () => void;
  readonly onSetup: () => void;
  readonly onEditRun: () => void;
}

export function EnvironmentDetail({
  project,
  workspace,
  elapsed,
  waiting,
  onStart,
  onSetup,
  onEditRun,
}: EnvironmentDetailProps) {
  const environment = workspace.environment;
  const recipe = project.recipe.kind === 'approved' ? project.recipe.recipe : undefined;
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
      const missing = missingFor(project.missingPackageManager, recipe);
      return (
        <RunNotice
          actions={
            <>
              {recipe.run
                ? startButton('Run')
                : !workspace.prepared &&
                  recipe.setup && (
                    <Button variant="primary" disabled={waiting} onClick={onSetup}>
                      Run setup
                    </Button>
                  )}
              {edit}
            </>
          }
        >
          <RecipeSummary recipe={recipe} />
          {missing && <MissingToolNote tool={missing} />}
          <p className={styles.detail}>
            {!recipe.run
              ? 'The recipe has no run command, so nothing serves a page.'
              : workspace.prepared || !recipe.setup
                ? `Starts the service, usually on port ${port}.`
                : `Runs setup first, then starts the service, usually on port ${port}.`}
          </p>
        </RunNotice>
      );
    }
    case 'setting-up':
    case 'stopping':
      return null;
    case 'setup-failed':
      return (
        <RunNotice
          actions={
            <>
              {startButton('Retry')}
              {edit}
            </>
          }
        >
          {environment.missing ? (
            <MissingToolNote tool={explained(environment.missing, project)} />
          ) : (
            <p className={styles.detail}>
              {environment.exit
                ? `Setup exited with ${describeExit(environment.exit)}.`
                : 'Setup could not copy the recipe’s files.'}
            </p>
          )}
        </RunNotice>
      );
    case 'running':
      return !environment.page && elapsed >= pageHintAfterSeconds ? (
        <RunNotice>
          <p className={styles.detail}>
            No process this service started answers HTTP yet. The page appears as soon as one does.
          </p>
        </RunNotice>
      ) : null;
    case 'exited':
      return (
        <RunNotice
          actions={
            <>
              {startButton('Run again')}
              {edit}
            </>
          }
        >
          {environment.missing ? (
            <MissingToolNote tool={explained(environment.missing, project)} />
          ) : (
            <p className={styles.detail}>
              {exitedCleanly(environment.exit)
                ? 'The service exited.'
                : `The service exited with ${describeExit(environment.exit)}.`}
            </p>
          )}
        </RunNotice>
      );
  }
}

function explained(missing: MissingTool, project: ProjectInfo): MissingTool {
  const known = project.missingPackageManager;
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

export function RunNotice({
  children,
  actions,
}: {
  readonly children: ReactNode;
  readonly actions?: ReactNode;
}) {
  return (
    <div className={styles.status}>
      {children}
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}
