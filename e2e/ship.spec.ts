import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { openDockTab } from './ui';
import { launchWorkspace } from './workspace';

const gitEnv = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Disnodo Test',
  GIT_AUTHOR_EMAIL: 'test@disnodo.invalid',
  GIT_COMMITTER_NAME: 'Disnodo Test',
  GIT_COMMITTER_EMAIL: 'test@disnodo.invalid',
};

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    env: { ...process.env, ...gitEnv },
    encoding: 'utf8',
  }).trim();
}

test('shipping commits and pushes, then prefills the browser PR form with branch work and the template', async () => {
  const template = '## Summary\n\n## Testing\n- [ ] Verified';
  const launched = await launchWorkspace(gitEnv, {
    session: false,
    agents: {
      commands: {
        gh: `case "$1 $2" in
  'pr view') echo 'no pull requests found' >&2; exit 1 ;;
  'pr list') echo '[]' ;;
  'repo view') printf '%s\\n' '${template}' ;;
  'pr create') printf '%s\\0' "$@" > "$(dirname "$0")/pr-create" ;;
  *) exit 1 ;;
esac`,
      },
    },
  });
  try {
    const { repo, window: page, workspace, worktree } = launched;
    const origin = join(launched.userDataDir, 'origin.git');
    git(repo.root, 'init', '--bare', '-b', 'main', origin);
    git(repo.root, 'remote', 'add', 'origin', origin);
    // Include a base commit that the local main has yet to pull.
    const tree = git(repo.root, 'rev-parse', 'HEAD^{tree}');
    const base = git(repo.root, 'commit-tree', tree, '-p', 'HEAD', '-m', 'Base-only commit');
    git(repo.root, 'push', 'origin', `${base}:refs/heads/main`);
    git(worktree, 'merge', '--ff-only', 'origin/main');

    await writeFile(join(worktree, 'feature.txt'), 'first change\n');
    git(worktree, 'add', 'feature.txt');
    git(worktree, 'commit', '-m', 'Add the feature');
    await writeFile(join(worktree, 'feature.txt'), 'final change\n');

    await openDockTab(page, 'Changes');
    const ship = page.getByRole('region', { name: 'Ship' });
    await ship.getByRole('textbox', { name: 'Commit message' }).fill('Polish the feature');
    await ship.getByRole('button', { name: 'Commit and open PR' }).click();
    await expect(ship.getByRole('button', { name: 'Open pull request' })).toBeVisible();
    await expect(ship.getByRole('alert')).toHaveCount(0);

    expect(git(origin, 'show', `refs/heads/${workspace.branch}:feature.txt`)).toBe('final change');
    const args = await readFile(join(launched.shim.dir, 'pr-create'), 'utf8');
    expect(args.split('\0').slice(0, -1)).toEqual([
      'pr',
      'create',
      '--web',
      '--base',
      'main',
      '--head',
      workspace.branch,
      '--title',
      'Add the feature',
      '--body',
      `${template}\n\n- Add the feature\n- Polish the feature`,
    ]);
  } finally {
    await launched.close();
  }
});
