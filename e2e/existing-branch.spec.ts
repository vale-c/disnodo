import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { landed, newWorkspaceChord, withWorld } from './docket-world';
import { burst } from './keys';
import { rowOf, startSession, tree, workspaceRows } from './sidebar-helpers';

test('a workspace starts on a branch that exists, the form says which branch and where first, and a branch in use is refused with the reason', async () => {
  test.setTimeout(120_000);
  await withWorld({ workspaces: [[0, 'Alpha']] }, async ({ page, repos, projects }) => {
    const root = repos[0]!.root;
    const git = (cwd: string, ...args: string[]) =>
      execFileSync(
        'git',
        ['-c', 'user.name=Disnodo', '-c', 'user.email=e2e@disnodo.invalid', ...args],
        { cwd, encoding: 'utf8' },
      ).trim();
    // A branch with a commit of its own, dated after every other.
    const tip = execFileSync(
      'git',
      ['-c', 'user.name=Disnodo', '-c', 'user.email=e2e@disnodo.invalid'].concat([
        'commit-tree',
        'HEAD^{tree}',
        '-p',
        'HEAD',
        '-m',
        'login work',
      ]),
      {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, GIT_COMMITTER_DATE: '2035-01-01T00:00:00Z' },
      },
    ).trim();
    git(root, 'branch', 'feature/login', tip);
    const refs = () => git(root, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads');
    const before = refs();
    const rows = tree(page).locator(workspaceRows);

    await startSession(page, 'Alpha', 'Terminal');
    await page.keyboard.press(newWorkspaceChord);
    const form = page.getByRole('form', { name: 'New workspace' });
    const nameField = form.getByRole('textbox', { name: 'Workspace name' });
    const create = form.getByRole('button', { name: /^Create workspace/ });
    await expect(nameField).toBeFocused();
    await expect(form).toContainText('from main');

    const picker = page.getByRole('dialog', { name: 'Branches' });
    const options = picker.getByRole('option');
    const openList = () => form.getByRole('button', { name: 'Use an existing branch…' }).click();
    /**
     * Opens the list and takes the branch that the letters narrow it to. The letters follow the
     * press with no wait: the list is open before the branches are read, so they are the search.
     */
    const choose = async (letters: string) => {
      await openList();
      await page.keyboard.type(letters);
      await expect(picker.getByRole('combobox')).toHaveValue(letters);
      await expect(options.first()).toContainText(letters);
      await page.keyboard.press('Enter');
      await expect(picker).toHaveCount(0);
    };

    // The branches a workspace can start on come first, and a branch in use says where.
    await openList();
    await expect(picker.getByRole('combobox')).toBeFocused();
    await expect(options).toHaveCount(3);
    await expect(options.first()).toHaveText(`feature/login${tip.slice(0, 7)}`);
    await expect(options.filter({ hasText: 'alpha' })).toHaveText('alphain Alpha');
    await expect(options.filter({ hasText: 'main' })).toContainText(/^mainin .+/);

    // Escape closes the list and leaves the form as it was.
    await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);
    await expect(form).toBeVisible();
    await expect(form).toContainText('from main');

    // A key that leaves the form closes the list with it, and Enter behind it creates nothing.
    await openList();
    await expect(picker.getByRole('combobox')).toBeFocused();
    await burst(page, 1, 'Enter');
    await expect.poll(() => landed(page)).toBe('Alpha');
    await expect(picker).toHaveCount(0);
    await expect(rows).toHaveCount(1);

    // A branch in use is refused in the form, with the reason, and nothing can be created.
    await page.keyboard.press(newWorkspaceChord);
    await expect(nameField).toBeFocused();
    await choose('main');
    await expect(form.getByRole('alert')).toHaveText(
      /^main is checked out in .+\. A branch can be checked out in one folder at a time\.$/,
    );
    await expect(nameField).toBeFocused();
    await expect(nameField).toHaveValue('main');
    await expect(create).toBeDisabled();
    await page.keyboard.press('Enter');
    await expect(form.getByRole('alert')).toHaveCount(1);
    await expect(rows).toHaveCount(1);

    // Back on a new branch the form reads as it did.
    await form.getByRole('button', { name: 'Start a new branch' }).click();
    await expect(form.getByRole('alert')).toHaveCount(0);
    await expect(nameField).toHaveValue('');
    await expect(form).toContainText('… from main');
    await expect(nameField).toBeFocused();

    // A name that was typed stays when a branch is chosen. The form's own follows the branch.
    await nameField.fill('Mine');
    await choose('main');
    await expect(nameField).toHaveValue('Mine');
    await form.getByRole('button', { name: 'Start a new branch' }).click();
    await expect(nameField).toHaveValue('Mine');
    await nameField.fill('');
    await choose('main');
    await expect(nameField).toHaveValue('main');

    // A free branch: the form states the branch, its commit and the folder before anything
    // exists. With nothing typed, Enter takes the first, the latest a workspace can start on.
    await form.getByRole('button', { name: 'Start a new branch' }).click();
    await openList();
    await expect(options.first()).toContainText('feature/login');
    await page.keyboard.press('Enter');
    await expect(nameField).toBeFocused();
    await expect(nameField).toHaveValue('feature/login');
    await expect(form).toContainText(`feature/login as it is, at ${tip.slice(0, 7)}`);
    await expect(form).toContainText('/feature-login');
    await expect(rows).toHaveCount(1);
    expect(refs()).toBe(before);

    await page.keyboard.press('Enter');
    await expect.poll(() => landed(page)).toBe('feature/login');
    const made = (await page.evaluate(() => window.disnodo.workspaces.list())).find(
      ({ name }) => name === 'feature/login',
    );
    expect(made).toMatchObject({ branch: 'feature/login', checkout: { kind: 'ready' } });
    expect(made!.path.endsWith('/feature-login')).toBe(true);
    expect(git(made!.path, 'branch', '--show-current')).toBe('feature/login');
    expect(git(made!.path, 'rev-parse', 'HEAD')).toBe(tip);
    // No branch was made, and none moved.
    expect(refs()).toBe(before);

    // The runtime refuses by itself, whatever a window sends.
    const refused = await page.evaluate(
      (id) => window.disnodo.workspaces.create(id, 'Sneak', 'feature/login'),
      projects[0]!.id,
    );
    expect(refused).toEqual({
      ok: false,
      error: `feature/login is checked out in ${made!.displayPath}, the folder of feature/login. A branch can be checked out in one folder at a time.`,
    });
    await expect(rowOf(page, 'Sneak')).toHaveCount(0);
    expect(existsSync(made!.path.replace(/feature-login$/, 'sneak'))).toBe(false);
    expect(refs()).toBe(before);

    // A branch whose name is longer than a workspace's can be. The form's own name is cut to
    // what a name can hold, and the workspace is created on the whole branch.
    const long = `long/${'a'.repeat(150)}/${'b'.repeat(150)}`;
    git(root, 'branch', long);
    await page.keyboard.press(newWorkspaceChord);
    await expect(nameField).toBeFocused();
    await choose('long/');
    await expect(nameField).toHaveValue(long.slice(0, 200));
    await expect(nameField).toBeFocused();
    await page.keyboard.press('Enter');
    await expect
      .poll(async () => {
        const all = await page.evaluate(() => window.disnodo.workspaces.list());
        return all.find(({ branch }) => branch === long)?.checkout.kind;
      })
      .toBe('ready');
  });
});

test('letters typed straight after the press for the list are the search, while the branches are still being read', async () => {
  test.setTimeout(120_000);
  await withWorld({ workspaces: [[0, 'Alpha']] }, async ({ page, repos }) => {
    const root = repos[0]!.root;
    // Enough branches that reading them takes far longer than a key takes to arrive.
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
    const made = Array.from({ length: 20_000 }, (_, n) => `create refs/heads/bulk/${n} ${head}\n`);
    execFileSync('git', ['update-ref', '--stdin'], { cwd: root, input: made.join('') });

    await startSession(page, 'Alpha', 'Terminal');
    await page.keyboard.press(newWorkspaceChord);
    const form = page.getByRole('form', { name: 'New workspace' });
    const nameField = form.getByRole('textbox', { name: 'Workspace name' });
    await expect(nameField).toBeFocused();
    await form.getByRole('button', { name: 'Use an existing branch…' }).click();
    await page.keyboard.type('bulk/1');
    const picker = page.getByRole('dialog', { name: 'Branches' });
    await expect(picker.getByRole('combobox')).toHaveValue('bulk/1');
    // The list fills under the search, and Enter takes its first.
    await expect(picker.getByRole('option').first()).toContainText('bulk/1');
    await page.keyboard.press('Enter');
    await expect(picker).toHaveCount(0);
    await expect(nameField).toBeFocused();
    await expect(nameField).toHaveValue(/^bulk\/1/);
    await expect(form).toContainText('as it is, at');
  });
});
