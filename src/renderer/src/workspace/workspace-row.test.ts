import { describe, expect, it } from 'vitest';
import type { EnvironmentState } from '@shared/workspace';
import { serviceState } from './workspace-row';

const exit = (code: number | null, signal: string | null = null) => ({ code, signal });
const page = { url: 'http://localhost:1/', port: 1 };

describe('serviceState', () => {
  const rows: readonly [EnvironmentState, ReturnType<typeof serviceState>][] = [
    [{ phase: 'idle' }, { glyph: 'idle', text: '' }],
    [
      { phase: 'setting-up', since: 0 },
      { glyph: 'active', text: 'setting up' },
    ],
    [
      { phase: 'setup-failed', exit: exit(1) },
      { glyph: 'failure', text: 'setup failed' },
    ],
    [
      { phase: 'setup-failed', exit: null },
      { glyph: 'failure', text: 'setup failed' },
    ],
    [
      { phase: 'running', since: 0, page: null },
      { glyph: 'active', text: 'starting' },
    ],
    [
      { phase: 'running', since: 0, page },
      { glyph: 'live', text: 'running' },
    ],
    [{ phase: 'stopping' }, { glyph: 'active', text: 'stopping' }],
    [
      { phase: 'exited', exit: exit(0) },
      { glyph: 'idle', text: 'exited' },
    ],
    [
      { phase: 'exited', exit: exit(1) },
      { glyph: 'failure', text: 'exit 1' },
    ],
    [
      { phase: 'exited', exit: exit(null, 'SIGKILL') },
      { glyph: 'failure', text: 'signal SIGKILL' },
    ],
    [
      { phase: 'port-conflict', ports: [1] },
      { glyph: 'failure', text: 'ports in use' },
    ],
    [
      { phase: 'ports-still-bound', ports: [1] },
      { glyph: 'attention', text: 'ports held' },
    ],
  ];

  it.each(rows)('reads %j as one glyph and a few words', (environment, expected) => {
    expect(serviceState(environment)).toEqual(expected);
  });
});
