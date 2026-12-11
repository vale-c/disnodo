import { describe, expect, it } from 'vitest';
import type { ProjectId, WorkspaceId } from '@shared/workspace';
import { noTrail, previousOf, trailTo, type Trail } from './previous';
import type { Selection } from './selection';

const [a, b, c] = ['a', 'b', 'c'] as unknown as [WorkspaceId, WorkspaceId, WorkspaceId];
const to = (id: WorkspaceId): Selection => ({ kind: 'workspace', id });
const form: Selection = { kind: 'new', projectId: 'p' as unknown as ProjectId };

function walk(start: WorkspaceId | undefined, steps: readonly Selection[]) {
  let trail: Trail = noTrail;
  let shown = start;
  for (const next of steps) {
    trail = trailTo(trail, shown, next);
    shown = next.kind === 'workspace' ? next.id : undefined;
  }
  return { trail, shown, previous: previousOf(trail, shown) };
}

describe('Previous workspace', () => {
  it('toggles between the last two workspaces shown, ignoring a repeat choice', () => {
    expect(walk(a, [to(a)]).previous).toBeUndefined();
    expect(walk(a, [to(b)]).previous).toBe(a);
    expect(walk(a, [to(b), to(a)]).previous).toBe(b);
    expect(walk(a, [to(b), to(b)]).previous).toBe(a);
  });

  it('does not count the new-workspace form as a place', () => {
    expect(walk(a, [to(b), form]).previous).toBe(b);
    expect(walk(a, [to(b), form, to(b)]).previous).toBe(a);
    expect(walk(a, [to(b), form, to(c)]).previous).toBe(b);
  });
});
