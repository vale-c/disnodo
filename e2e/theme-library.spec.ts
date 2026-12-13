import { readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launchApp } from './launch';
import { listSessions, openDockTab, typeInTerminal, waitForTerminal } from './ui';
import { choose, launchWorkspace } from './workspace';

const openSettings = (page: Page) =>
  page.getByRole('button', { name: 'Settings', exact: true }).click();
async function themeAction(page: Page, name: string) {
  await page.getByRole('button', { name: 'Manage' }).click();
  await page.getByRole('menuitem', { name }).click();
}

const token = (page: Page, name: string) =>
  page.locator('html').evaluate((root, name) => root.style.getPropertyValue(name), name);

const diffHasColour = (page: Page, colour: string) =>
  page.locator('diffs-container').evaluate((element, colour) => {
    const rendered = element.shadowRoot?.querySelectorAll('span');
    return [...(rendered ?? [])].some(
      (span) => span.textContent.includes('ink') && getComputedStyle(span).color === colour,
    );
  }, colour);

test('a theme previews, repaints an active agent, survives restart and can be exported or removed', async () => {
  const profile = test.info().outputPath('profile');
  const first = await launchWorkspace(
    {},
    { session: 'Claude Code', keepUserData: true, userDataDir: profile },
  );
  const page = first.window;
  try {
    await typeInTerminal(page, 'state=working');
    await waitForTerminal(page, /ok state=working/);
    const before = await page.evaluate(() => window.disnodo.terminal.list());

    await writeFile(join(first.worktree, 'message.js'), 'export const message = "ink";\n');
    await openDockTab(page, 'Changes');
    const diff = page.locator('diffs-container');
    await expect(diff.getByText(/"ink"/)).toBeVisible();

    await openSettings(page);
    await page.getByRole('radio', { name: 'Dark', exact: true }).click();
    const manage = page.getByRole('button', { name: 'Manage' });
    await manage.press('Enter');
    await expect(page.getByRole('menuitem', { name: 'Import…' })).toBeFocused();
    await page.keyboard.press('Enter');
    const importField = page.getByLabel('Import a theme');
    await expect(importField).toBeFocused();
    await page.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
    await expect(manage).toBeFocused();
    await themeAction(page, 'Import…');
    await importField.fill('{ "colors": }');
    await page.getByRole('button', { name: 'Preview theme' }).click();
    await expect(page.getByRole('alert')).toContainText('Check the JSON');
    const raw = `{
      "name": "Ink",
      "type": "dark",
      "colors": {
        "editor.background": "#17212f",
        "terminal.background": "#0b111a",
        "terminal.ansiGreen": "#99d7b4",
      },
      "tokenColors": [{ "scope": "string", "settings": { "foreground": "#bdedc8" }}],
    }`;
    await page.getByLabel('Import a theme').fill(raw);
    await page.getByRole('button', { name: 'Preview theme' }).click();
    await expect.poll(() => token(page, '--surface-work')).toBe('#17212f');
    expect(await token(page, '--terminal-background')).toBe('#0b111a');
    await expect.poll(() => diffHasColour(page, 'rgb(189, 237, 200)')).toBe(true);
    await page.keyboard.press('Escape');
    await expect.poll(() => token(page, '--surface-work')).toBe('#0b0c10');
    expect(
      (await page.evaluate(() => window.disnodo.settings.get())).appearance.themeLibrary,
    ).toEqual([]);

    await openSettings(page);
    await themeAction(page, 'Import…');
    await page.getByLabel('Import a theme').fill(raw);
    await page.getByRole('button', { name: 'Preview theme' }).click();
    await page.getByRole('button', { name: 'Save & apply' }).click();
    await expect(page.getByRole('button', { name: /^Ink/ })).toBeVisible();

    await page.getByRole('button', { name: 'Edit theme JSON' }).click();
    const json = page.getByLabel('Theme JSON');
    await json.fill((await json.inputValue()).replace('#bdedc8', '#ecc6ee'));
    await page.getByRole('button', { name: 'Preview theme' }).click();
    await expect.poll(() => diffHasColour(page, 'rgb(236, 198, 238)')).toBe(true);
    await page.getByRole('button', { name: 'Cancel preview' }).click();
    await expect.poll(() => diffHasColour(page, 'rgb(189, 237, 200)')).toBe(true);

    await page.getByRole('button', { name: 'Edit theme JSON' }).click();
    await json.fill((await json.inputValue()).replace('#bdedc8', '#ecc6ee'));
    await page.getByRole('button', { name: 'Preview theme' }).click();
    await page.getByRole('button', { name: 'Save & apply' }).click();
    await expect.poll(() => diffHasColour(page, 'rgb(236, 198, 238)')).toBe(true);
    const accent = page.getByRole('textbox', { name: 'Accent hex colour' });
    await accent.fill('#fcdc7a');
    await expect.poll(() => token(page, '--accent')).toBe('#fcdc7a');
    expect(await token(page, '--terminal-green')).toBe('#99d7b4');
    expect(await token(page, '--syntax-string')).toBe('#ecc6ee');
    await page.getByRole('button', { name: 'Apply theme' }).click();
    await page.getByRole('button', { name: 'Close settings' }).click();
    await waitForTerminal(page, /ok state=working/);
    const after = await page.evaluate(() => window.disnodo.terminal.list());
    expect(after[0]?.id).toBe(before[0]?.id);
    expect(after[0]?.status.kind).toBe('running');
  } finally {
    await first.close();
  }

  const restarted = await launchApp({}, { userDataDir: profile });
  try {
    const { app, window: page } = restarted;
    await expect.poll(() => token(page, '--surface-work')).toBe('#17212f');
    await openSettings(page);
    await expect(page.getByRole('heading', { name: 'Ink', exact: true })).toBeVisible();
    await expect.poll(() => token(page, '--accent')).toBe('#fcdc7a');
    await page.getByRole('button', { name: 'Restore theme accent' }).click();
    await page.getByRole('button', { name: 'Apply theme' }).click();
    await expect.poll(() => token(page, '--accent')).toBe('#b9a6ff');
    await page.getByRole('button', { name: 'Duplicate theme' }).click();
    await expect(page.getByLabel('Theme JSON')).toHaveValue(/Ink copy/);
    await page.getByRole('button', { name: 'Preview theme' }).click();
    await page.getByRole('button', { name: 'Add only' }).click();
    await expect(page.getByRole('button', { name: 'Ink copy', exact: true })).toBeVisible();

    const exportPath = join(profile, 'exported-theme.json');
    await app.evaluate(({ session }, path) => {
      session.defaultSession.once('will-download', (_, item) => {
        item.setSavePath(path);
      });
    }, exportPath);
    await page.getByRole('button', { name: 'Export theme JSON' }).click();
    await expect
      .poll(() => readFile(exportPath, 'utf8').catch(() => ''))
      .toContain('"name": "Ink"');

    await page.getByRole('button', { name: 'Remove theme' }).click();
    await page
      .getByRole('group', { name: 'Confirm theme removal' })
      .getByRole('button', { name: 'Remove', exact: true })
      .click();
    await expect.poll(() => token(page, '--surface-work')).toBe('#0b0c10');
    await expect(page.getByRole('heading', { name: 'Disnodo', exact: true })).toBeVisible();
    await themeAction(page, 'Create…');
    await page.getByRole('button', { name: 'Copy agent prompt' }).click();
    await expect(page.getByRole('button', { name: 'Prompt copied' })).toBeVisible();
    await page.getByLabel('Theme JSON').fill(
      JSON.stringify({
        name: 'Daybreak',
        type: 'light',
        colors: { 'editor.background': '#f3ece0', focusBorder: '#654c83' },
      }),
    );
    await page.getByRole('button', { name: 'Preview theme' }).click();
    await page.getByRole('button', { name: 'Edit theme JSON' }).click();
    await expect(page.getByLabel('Theme JSON')).toHaveValue(/Daybreak/);
    await page.getByRole('button', { name: 'Preview theme' }).click();
    await page.getByRole('button', { name: 'Add only' }).click();
    await expect(page.getByRole('button', { name: 'Daybreak' })).toBeVisible();
    expect(await token(page, '--surface-work')).toBe('#0b0c10');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.getByRole('radio', { name: 'System', exact: true }).click();
    await page.getByRole('button', { name: 'Daybreak', exact: true }).click();
    await expect.poll(() => token(page, '--surface-work')).toBe('#f3ece0');
    await page.getByRole('button', { name: 'Use for Light' }).click();
    await expect.poll(() => token(page, '--surface-work')).toBe('#0b0c10');
    await expect(page.getByRole('radio', { name: 'System', exact: true })).toBeChecked();
    await page.emulateMedia({ colorScheme: 'light' });
    await expect.poll(() => token(page, '--surface-work')).toBe('#f3ece0');
  } finally {
    await restarted.close();
  }
});

test('theme requests use the ordinary composer and preserve its drafts', async () => {
  const app = await launchWorkspace({}, { session: false });
  const page = app.window;
  const ask = () => themeAction(page, 'Ask an agent');
  const prompt = page.getByRole('textbox', { name: 'Prompt' });
  try {
    await page.getByRole('button', { name: 'New task', exact: true }).click();
    await prompt.fill('A different unsent task');
    const attachment = join(app.shim.dir, 'notes.txt');
    await writeFile(attachment, 'ordinary task notes');
    await app.app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
    }, attachment);
    await page.getByRole('button', { name: 'Attach files' }).click();
    const notes = page.getByRole('button', { name: 'Remove notes.txt' });
    await expect(notes).toBeVisible();

    await openSettings(page);
    await ask();
    await expect(page.getByRole('heading', { name: 'New task' })).toBeVisible();
    await expect(prompt).toBeFocused();
    await expect(prompt).toHaveValue(/Design a Disnodo theme/);
    await expect(notes).toBeHidden();
    expect(await listSessions(page)).toEqual([]);
    const newTask = () => page.getByRole('button', { name: 'New task', exact: true }).click();
    const reference = join(app.shim.dir, 'reference.txt');
    await writeFile(reference, 'amber colour references');
    await app.app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
    }, reference);
    const attachedReference = page.getByRole('button', { name: 'Remove reference.txt' });
    const attachReference = async () => {
      await page.getByRole('button', { name: 'Attach files' }).click();
      await expect(attachedReference).toBeVisible();
    };
    await attachReference();
    await prompt.fill('Cancelled theme idea');
    await prompt.press('Escape');
    await newTask();
    await expect(prompt).toHaveValue('A different unsent task');
    await expect(notes).toBeVisible();
    await expect(attachedReference).toBeHidden();

    await openSettings(page);
    await ask();
    await expect(prompt).toHaveValue(/Design a Disnodo theme/);
    await expect(attachedReference).toBeHidden();
    await prompt.fill('Abandoned theme idea');
    await page.getByText('Fixture work', { exact: true }).click();
    await expect(prompt).toBeHidden();

    await openSettings(page);
    await ask();
    await expect(prompt).toHaveValue(/VS Code colour-theme JSON/);
    const idea = 'Use a warm charcoal background with amber accents.';
    const request = `${await prompt.inputValue()}\n\n${idea}`;
    await prompt.fill(request);
    await attachReference();
    await choose(page, 'Agent', 'Codex');
    await page.getByRole('button', { name: 'Start task' }).click();

    const sent = async () => (await app.shim.codexRuns())[0]?.at(-1);
    await expect.poll(sent).toContain('reference.txt');
    expect(await sent()).toMatch(/^Design a Disnodo theme/);
    expect((await sent())?.split('\n\nAttachments:')[0]).toBe(request);
    expect(await sent()).not.toContain('notes.txt');
    const tasks = await page.evaluate(() => window.disnodo.workspaces.list());
    const task = tasks.find((task) => task.name === 'Design a Disnodo theme');
    expect(task?.projectId).toBeNull();
    const generated = join(task!.path, 'amber.json');
    const base = join(task!.path, 'base.json');
    await writeFile(
      base,
      '{"type":"dark","colors":{"editor.background":"#25201a","terminal.background":"#1c1711"},"tokenColors":[{"scope":"string","settings":{"foreground":"#ebdeb5"}}]}',
    );
    await writeFile(
      generated,
      '{"name":"Amber","include":"./base.json","colors":{"editor.background":"#211b14"}}',
    );
    await app.app.evaluate(
      ({ dialog }, { path, dir }) => {
        dialog.showOpenDialog = (...args: unknown[]) => {
          if ((args.at(-1) as Electron.OpenDialogOptions).defaultPath !== dir)
            throw new Error('The theme picker did not start in the task folder.');
          return Promise.resolve({ canceled: false, filePaths: [path] });
        };
      },
      { path: generated, dir: task!.path },
    );
    await openSettings(page);
    await themeAction(page, 'Import…');
    await page.getByRole('button', { name: 'Choose file…' }).click();
    await expect(page.getByRole('heading', { name: 'Amber', exact: true })).toBeVisible();
    expect(await token(page, '--surface-work')).toBe('#211b14');
    expect(await token(page, '--terminal-background')).toBe('#1c1711');
    expect(await token(page, '--syntax-string')).toBe('#ebdeb5');
    await unlink(base);
    await page.getByRole('button', { name: 'Add only' }).click();
    await page.getByRole('button', { name: 'Amber', exact: true }).click();
    await page.getByRole('button', { name: 'Refine with an agent' }).click();
    await expect(page.getByRole('heading', { name: 'New task' })).toBeVisible();
    await expect(prompt).toHaveValue(/Refine Amber/);
    await expect(prompt).toHaveValue(/"editor.background":"#211b14"/);
    await app.app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
    }, reference);
    await attachReference();
    await choose(page, 'Project', app.project.name);
    await expect(prompt).toHaveValue(/Refine Amber/);
    await expect(attachedReference).toBeVisible();
    await choose(page, 'Agent', 'Choose an agent later');
    await expect(page.getByRole('textbox', { name: 'Task name' })).toBeVisible();
    await choose(page, 'Agent', 'Codex');
    await expect(prompt).toHaveValue(/Refine Amber/);
    await prompt.fill('Review the attached design notes');
    await page.getByRole('button', { name: 'Start task' }).click();
    await expect
      .poll(async () => (await app.shim.codexRuns())[1]?.at(-1))
      .toContain('reference.txt');
    expect((await app.shim.codexRuns())[1]?.at(-1)).toMatch(
      /^Review the attached design notes\n\nAttachments:\n/,
    );
    const made = await page.evaluate(() => window.disnodo.workspaces.list());
    expect(made.find((task) => task.name === 'Review the attached design notes')?.projectId).toBe(
      app.project.id,
    );
    await newTask();
    await expect(prompt).toHaveValue('A different unsent task');
    await expect(notes).toBeVisible();
    await expect(attachedReference).toBeHidden();
  } finally {
    await app.close();
  }
});
