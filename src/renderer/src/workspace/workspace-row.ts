import { exitedCleanly, exitText } from '@shared/attention';
import type { EnvironmentState } from '@shared/workspace';
import type { GlyphState } from '../ui/Glyph';

export interface ServiceState {
  readonly glyph: GlyphState;
  /** A few words, or empty when nothing is happening. */
  readonly text: string;
}

/** The one mapping from a workspace's environment phase to a glyph and words, for the sidebar and the run pane. */
export function serviceState(environment: EnvironmentState): ServiceState {
  switch (environment.phase) {
    case 'idle':
      return { glyph: 'idle', text: '' };
    case 'setting-up':
      return { glyph: 'active', text: 'setting up' };
    case 'setup-failed':
      return { glyph: 'failure', text: 'setup failed' };
    case 'running':
      return environment.page
        ? { glyph: 'live', text: 'running' }
        : { glyph: 'active', text: 'starting' };
    case 'stopping':
      return { glyph: 'active', text: 'stopping' };
    case 'exited':
      return exitedCleanly(environment.exit)
        ? { glyph: 'idle', text: 'exited' }
        : { glyph: 'failure', text: exitText(environment.exit) };
    case 'port-conflict':
      return { glyph: 'failure', text: 'ports in use' };
    case 'ports-still-bound':
      return { glyph: 'attention', text: 'ports held' };
  }
}
