import { describe, expect, it } from 'vitest';
import type { ProjectId, WorkspaceId } from '@shared/workspace';
import { noTrail, previousOf, trailTo, type Trail } from './previous';
import type { Selection } from './selection';

const [a, b, c] = ['a', 'b', 'c'] as unknown as [WorkspaceId, WorkspaceId, WorkspaceId];
const to = (id: WorkspaceId): Selection => ({ kind: 'workspace', id });
const form: Selection = { kind: 'new', projectId: 'p' as unknown as ProjectId };

/** Follows the window through `steps`, the way it shows what it is told to. */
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
  it('has nowhere to go until the window has shown two workspaces', () => {
    expect(previousOf(noTrail, undefined)).toBeUndefined();
    expect(previousOf(noTrail, a)).toBeUndefined();
    expect(walk(a, [to(a)]).previous).toBeUndefined();
  });

  it('goes to the workspace shown before, and from there back again', () => {
    expect(walk(a, [to(b)]).previous).toBe(a);
    expect(walk(a, [to(b), to(a)]).previous).toBe(b);
    expect(walk(a, [to(b), to(c)]).previous).toBe(b);
  });

  it('is not changed by choosing the workspace on screen again', () => {
    expect(walk(a, [to(b), to(b)]).previous).toBe(a);
  });

  it('goes from the form for a new workspace to the workspace left for it', () => {
    expect(walk(a, [form]).previous).toBe(a);
    expect(walk(a, [to(b), form]).previous).toBe(b);
  });

  it('keeps what it had when the form is left for the workspace it covered', () => {
    expect(walk(a, [to(b), form, to(b)]).previous).toBe(a);
  });

  it('goes from a workspace made in the form to the workspace left for the form', () => {
    expect(walk(a, [to(b), form, to(c)]).previous).toBe(b);
    expect(walk(a, [form, form, to(c)]).previous).toBe(a);
  });

  it('counts a workspace the window came to show without being told to', () => {
    // On b, which is forgotten, so the window shows c. The one before c is b, though b is gone.
    const { trail } = walk(a, [to(b)]);
    expect(previousOf(trail, c)).toBe(b);
    expect(previousOf(trailTo(trail, c, to(a)), a)).toBe(c);
  });
});
