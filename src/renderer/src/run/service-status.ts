import { useEffect, useState } from 'react';
import type { PreviewState } from '@shared/preview';
import type { EnvironmentState, ProjectInfo } from '@shared/workspace';
import type { GlyphState } from '../ui/Glyph';
import { serviceState } from '../workspace/workspace-row';
import { displayUrl } from './AddressBar';

export interface ToolbarStatus {
  readonly glyph: GlyphState;
  readonly text: string;
  readonly label: string;
  readonly mono?: boolean;
}

export function toolbarStatus({
  environment,
  page,
  preview,
  reviewing,
  elapsed,
}: {
  environment: EnvironmentState;
  page: { url: string } | null;
  preview: PreviewState | null | undefined;
  reviewing: boolean;
  elapsed: number;
}): ToolbarStatus {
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

export function isRunning(environment: EnvironmentState): boolean {
  return (
    environment.phase === 'setting-up' ||
    environment.phase === 'running' ||
    environment.phase === 'stopping'
  );
}

/** Changed since approval or unreadable; a recipe never approved waits until the first run. */
export function recipeNeedsReview(recipe: ProjectInfo['recipe'] | undefined): boolean {
  return recipe?.kind === 'invalid' || (recipe?.kind === 'unapproved' && recipe.changed);
}

/** Whole seconds since `since`, ticking while it is set. */
export function useElapsed(since: number | undefined): number {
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
