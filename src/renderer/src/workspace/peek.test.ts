import { describe, expect, it } from 'vitest';
import type { TerminalSessionId } from '@shared/terminal';
import type { WorkspaceId } from '@shared/workspace';
import type { Request } from './docket';
import { nextPeek, peekable } from './peek';

const sid = (id: string) => id as TerminalSessionId;
const request = (key: string, session?: string): Request => ({
  kind: 'approve',
  fact: key,
  since: 0,
  key,
  workspaceId: 'w' as WorkspaceId,
  deferred: false,
  ...(session !== undefined && { sessionId: sid(session) }),
});

describe('peekable', () => {
  const line = [
    request('a1', 'a'),
    request('service'),
    request('b1', 'b'),
    request('a2', 'a'),
    request('past', 'gone'),
    request('c1', 'c'),
  ];
  const screens = new Set(['a', 'b', 'c'].map(sid));

  it('keeps the order of the line, with each session once', () => {
    expect(peekable(line, screens, undefined)).toEqual(['a', 'b', 'c']);
  });

  it('leaves out the session in front, and requests with no live terminal', () => {
    expect(peekable(line, screens, sid('b'))).toEqual(['a', 'c']);
  });
});

describe('nextPeek', () => {
  const candidates = ['a', 'b', 'c'].map(sid);

  it('starts at the head of the line and steps along it', () => {
    expect(nextPeek(candidates, undefined)).toBe('a');
    expect(nextPeek(candidates, sid('a'))).toBe('b');
    expect(nextPeek(candidates, sid('b'))).toBe('c');
  });

  it('has nothing after the last one, or with no candidates', () => {
    expect(nextPeek(candidates, sid('c'))).toBeUndefined();
    expect(nextPeek([], undefined)).toBeUndefined();
    expect(nextPeek([], sid('a'))).toBeUndefined();
  });

  it('goes to the head when the session shown has left the line', () => {
    expect(nextPeek(candidates, sid('answered'))).toBe('a');
  });
});
