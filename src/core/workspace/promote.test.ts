import { chmod, mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { git, listWorktrees } from '../git/git';
import { gitEnv } from '../environment/fixture';
import { setUp, workspace } from './manager.fixture';

async function tasks(name = 'Explore') {
  const { fixture, manager, db } = await setUp();
  const project = await manager.addProject(fixture.project);
  const source = await manager.createWorkspace(null, { name });
  const run = (args: readonly string[], cwd = fixture.project) => git(args, { cwd, env: gitEnv });
  const move = (stop = () => Promise.resolve()) =>
    manager.moveToProject(source.id, project.id, stop);
  return { manager, db, project, source, move, run, repo: fixture.project };
}

it('keeps task identity, copies files and claims a fresh branch past existing refs', async () => {
  const { manager, source, project, move, run } = await tasks();
  const head = await run(['rev-parse', 'HEAD']);
  await run(['branch', 'explore']);
  await mkdir(join(source.path, 'empty'));
  await writeFile(join(source.path, '.draft'), 'draft');
  await chmod(join(source.path, '.draft'), 0o755);
  await move(async () => {
    await writeFile(join(source.path, 'last-write.txt'), 'saved while the terminal closed');
  });

  const moved = await workspace(manager, source.id);
  expect(moved).toMatchObject({
    id: source.id,
    name: source.name,
    projectId: project.id,
    branch: 'explore-2',
  });
  expect(await run(['rev-parse', 'HEAD'], moved.path)).toBe(head);
  expect(await run(['rev-parse', 'explore'])).toBe(head);
  expect(await readFile(join(moved.path, '.draft'), 'utf8')).toBe('draft');
  expect(await readFile(join(source.path, '.draft'), 'utf8')).toBe('draft');
  expect((await stat(join(moved.path, '.draft'))).mode & 0o100).toBe(0o100);
  expect((await stat(join(moved.path, 'empty'))).isDirectory()).toBe(true);
  expect(await readFile(join(moved.path, 'last-write.txt'), 'utf8')).toContain('terminal closed');
  await expect(move()).rejects.toThrow(/without a project/);
});

it('refuses file and task name collisions without stopping a terminal', async () => {
  const { manager, source, project, move, run, repo } = await tasks();
  const stop = vi.fn(() => Promise.resolve());
  await writeFile(join(repo, 'collision.txt'), 'project');
  await run(['add', 'collision.txt']);
  await run(['commit', '-m', 'Project file']);
  await writeFile(join(source.path, 'collision.txt'), 'task');
  await expect(move(stop)).rejects.toThrow('already has an entry at collision.txt');
  expect(await listWorktrees(repo, gitEnv)).toHaveLength(1);
  expect(await run(['branch', '--list', 'explore'])).toBe('');
  expect(await readFile(join(source.path, 'collision.txt'), 'utf8')).toBe('task');
  expect(await readFile(join(repo, 'collision.txt'), 'utf8')).toBe('project');
  expect(await workspace(manager, source.id)).toEqual(source);

  await manager.createWorkspace(project.id, { name: source.name });
  await expect(move(stop)).rejects.toThrow('already has a task named Explore');
  expect(stop).not.toHaveBeenCalled();
});

it('refuses nested repositories, filesystem links and a terminal that failed to end', async () => {
  const { manager, source, move, run, repo } = await tasks();
  const nested = join(source.path, 'scratch');
  await mkdir(nested);
  await run(['init', '-q'], nested);
  const stop = vi.fn(() => Promise.resolve());
  await expect(move(stop)).rejects.toThrow('Git repository at scratch');
  expect(stop).not.toHaveBeenCalled();

  const another = await manager.createWorkspace(null, { name: 'Another' });
  await symlink(repo, join(another.path, 'external'));
  const listed = (await manager.projects())[0]!;
  await expect(manager.moveToProject(another.id, listed.id, stop)).rejects.toThrow(
    'link or special file at external',
  );
  expect(stop).not.toHaveBeenCalled();

  const last = await manager.createWorkspace(null, { name: 'Last' });
  await expect(
    manager.moveToProject(last.id, listed.id, () =>
      Promise.reject(new Error('Terminal did not end')),
    ),
  ).rejects.toThrow('Terminal did not end');
  expect(await workspace(manager, last.id)).toEqual(last);
  expect(manager.taskPath(last.id)).toBe(last.path);
  expect(await listWorktrees(repo, gitEnv)).toHaveLength(1);
});

it('keeps the original and the copied files if publishing the new checkout fails', async () => {
  const { manager, db, source, move, repo } = await tasks();
  await writeFile(join(source.path, 'draft'), 'keep my work');
  db.exec(`CREATE TRIGGER refuse_move BEFORE UPDATE OF project_id ON workspaces
    BEGIN SELECT RAISE(ABORT, 'Catalog write failed'); END;`);
  await expect(move()).rejects.toThrow(/original task.*new checkout/);
  expect(await workspace(manager, source.id)).toEqual(source);
  const staged = (await listWorktrees(repo, gitEnv)).find(
    (tree) => tree.ref === 'refs/heads/explore',
  );
  expect(staged).toBeDefined();
  expect(await readFile(join(staged!.path, 'draft'), 'utf8')).toBe('keep my work');
});
