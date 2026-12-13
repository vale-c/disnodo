import { useEffect, useState } from 'react';
import type { UpdateState } from '@shared/updates';
import { Button } from '../ui/Button';
import { Row } from './controls';
import styles from './SettingsDialog.module.css';

type UpdateAction = 'check' | 'download' | 'restart';

interface UpdateControl {
  readonly message?: string;
  readonly label: string;
  readonly action?: UpdateAction;
}

const buildName = __DISNODO_BUILD__.version.endsWith(__DISNODO_BUILD__.commit)
  ? __DISNODO_BUILD__.version
  : `${__DISNODO_BUILD__.version} (${__DISNODO_BUILD__.commit})`;

export function AboutRows() {
  return (
    <>
      <Row label="Disnodo version">
        <span className={styles.version}>{buildName}</span>
      </Row>
      <AppUpdates />
    </>
  );
}

function controlFor(state: UpdateState): UpdateControl | undefined {
  switch (state.kind) {
    case 'disabled':
    case 'manual':
      return undefined;
    case 'idle':
      return { label: 'Check for updates', action: 'check' };
    case 'checking':
      return { label: 'Checking…' };
    case 'up-to-date':
      return { message: 'You’re up to date.', label: 'Check for updates', action: 'check' };
    case 'available':
      return {
        message: `Update ${state.version} is available.`,
        label: 'Download update',
        action: 'download',
      };
    case 'downloading':
      return { message: `Downloading update… ${state.percent}%`, label: 'Downloading…' };
    case 'ready':
      return {
        message: `Update ${state.version} ready to install on restart.`,
        label: 'Restart',
        action: 'restart',
      };
    case 'restarting':
      return { message: `Preparing to install update ${state.version}.`, label: 'Restarting…' };
    case 'failed':
      return { message: state.message, label: 'Retry', action: state.action };
  }
}

function AppUpdates() {
  const [state, setState] = useState<UpdateState>();
  const updates = window.disnodo.updates;
  useEffect(() => {
    let useInitialState = true;
    const stop = updates.onChanged((next) => {
      useInitialState = false;
      setState(next);
    });
    void updates
      .state()
      .then((current) => {
        if (useInitialState) setState(current);
      })
      .catch(() => undefined);
    return () => {
      useInitialState = false;
      stop();
    };
  }, [updates]);

  if (state?.kind === 'manual') {
    return (
      <Row label="Updates" hint="Download and install macOS updates manually.">
        <Button
          onClick={() => void window.disnodo.openLink('https://github.com/vale-c/disnodo/releases')}
        >
          Open GitHub Releases
        </Button>
      </Row>
    );
  }

  const control = state && controlFor(state);
  if (!control) return null;
  const { action, message, label } = control;
  return (
    <Row
      label="Updates"
      hint={
        <>
          <span role={state.kind === 'failed' ? 'alert' : 'status'}>{message}</span>
          {state.kind === 'downloading' && (
            <progress
              className={styles.updateProgress}
              aria-label="Update download progress"
              max={100}
              value={state.percent}
            />
          )}
        </>
      }
    >
      <Button
        disabled={action === undefined}
        onClick={() => {
          if (action) void updates[action]().catch(() => undefined);
        }}
      >
        {label}
      </Button>
    </Row>
  );
}
