import { describe, expect, it, vi } from 'vitest';
import type { Preferences } from '../core/storage/preferences';
import { agentWords } from './settings-bridge';

vi.mock('electron', () => ({ nativeTheme: {} }));

function stored(values: Record<string, string>): Preferences {
  return { get: (key: string) => values[key] } as unknown as Preferences;
}

describe('agentWords', () => {
  it('gives full access when the developer has chosen nothing', () => {
    expect(agentWords(stored({}), 'codex')).toEqual(['--dangerously-bypass-approvals-and-sandbox']);
  });

  it('asks first when the stored access cannot be read', () => {
    expect(agentWords(stored({ 'agent-launch:claude': '{"access":"plan"}' }), 'claude')).toEqual(
      [],
    );
    expect(agentWords(stored({ 'agent-launch:claude': '{oops' }), 'claude')).toEqual([]);
  });

  it("leaves approvals to the developer's own flags", () => {
    expect(agentWords(stored({ 'agent-args:codex': '-a on-request' }), 'codex')).toEqual([
      '-a',
      'on-request',
    ]);
  });
});
