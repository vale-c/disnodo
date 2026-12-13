import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launchApp } from './launch';
import { listSessions, openDockTab, typeInTerminal, waitForTerminal } from './ui';
import { choose, launchWorkspace } from './workspace';

const openSettings = (page: Page) =>
  page.getByRole('button', { name: 'Settings', exact: true }).click();
const token = (page: Page, name: string) =>
  page.locator('html').evaluate((root, name) => root.style.getPropertyValue(name), name);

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
    const defaultBackground = await token(page, '--surface-work');

    await writeFile(join(first.worktree, 'message.js'), 'export const message = "ink";\n');
    await openDockTab(page, 'Changes');
    const diff = page.locator('diffs-container');
    await expect(diff.getByText(/"ink"/)).toBeVisible();

    await openSettings(page);
    await page.getByRole('button', { name: 'Import…' }).click();
    await page.getByLabel('Import a theme').fill('{ "colors": }');
    await page.getByRole('button', { name: 'Preview theme' }).click();
    await expect(page.getByRole('alert')).toContainText('Check the JSON');
    await page.getByLabel('Theme file').setInputFiles({
      name: 'Ink.jsonc',
      mimeType: 'application/json',
      buffer: Buffer.from(`{
        "type": "dark",
        "colors": {
          "editor.background": "#17212f",
          "terminal.background": "#0b111a",
          "terminal.ansiGreen": "#99d7b4",
        },
        "tokenColors": [{ "scope": "string", "settings": { "foreground": "#bdedc8" }}],
      }`),
    });
    await expect(page.getByRole('heading', { name: 'Ink', exact: true })).toBeVisible();
    expect(await token(page, '--surface-work')).toBe(defaultBackground);
    await page.getByRole('button', { name: 'Add & apply' }).click();
    await expect.poll(() => token(page, '--surface-work')).toBe('#17212f');
    expect(await token(page, '--terminal-background')).toBe('#0b111a');
    expect(await token(page, '--syntax-string')).toBe('#bdedc8');
    await page.getByRole('radio', { name: 'blue', exact: true }).click();
    await expect(page.getByRole('radio', { name: 'blue', exact: true })).toBeChecked();
    expect(await token(page, '--terminal-green')).toBe('#99d7b4');
    expect(await token(page, '--syntax-string')).toBe('#bdedc8');

    await page.getByRole('button', { name: 'Close settings' }).click();
    await expect
      .poll(() =>
        diff.evaluate((element) => {
          const rendered = element.shadowRoot?.querySelectorAll('span');
          return [...(rendered ?? [])].some(
            (span) =>
              span.textContent.includes('ink') &&
              getComputedStyle(span).color === 'rgb(189, 237, 200)',
          );
        }),
      )
      .toBe(true);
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
    await page.getByRole('button', { name: 'Create…' }).click();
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
    await page.getByRole('button', { name: 'Use in light mode' }).click();
    await expect.poll(() => token(page, '--surface-work')).toBe('#f3ece0');
    await page.getByRole('radio', { name: 'Dark', exact: true }).click();
    await expect.poll(() => token(page, '--surface-work')).toBe('#0b0c10');
  } finally {
    await restarted.close();
  }
});

test('Ask an agent starts an isolated theme task with the edited request', async () => {
  const app = await launchWorkspace({}, { session: false });
  const page = app.window;
  const ask = () => page.getByRole('button', { name: 'Ask an agent' }).click();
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
    await expect(page.getByRole('heading', { name: 'Design a theme' })).toBeVisible();
    await expect(prompt).toBeFocused();
    await expect(prompt).toHaveValue(/Design a Disnodo theme/);
    await expect(notes).toBeHidden();
    expect(await listSessions(page)).toEqual([]);
    const idea = 'Use a warm charcoal background with amber accents.';
    await prompt.fill(`${await prompt.inputValue()}\n\n${idea}`);

    await page.getByRole('button', { name: 'New task', exact: true }).click();
    await expect(prompt).toHaveValue('A different unsent task');
    await expect(notes).toBeVisible();
    await openSettings(page);
    await ask();
    await expect(prompt).toHaveValue(new RegExp(idea));
    await choose(page, 'Agent', 'Codex');
    await page.getByRole('button', { name: 'Start task' }).click();

    const sent = async () => (await app.shim.codexRuns())[0]?.at(-1);
    await expect.poll(sent).toContain(idea);
    expect(await sent()).toContain('VS Code colour-theme JSON');
    expect(await sent()).not.toContain('notes.txt');
    const tasks = await page.evaluate(() => window.disnodo.workspaces.list());
    expect(tasks.find((task) => task.name === 'Design a Disnodo theme')?.projectId).toBeNull();
  } finally {
    await app.close();
  }
});
