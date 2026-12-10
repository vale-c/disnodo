// Runs the developer's real, signed-in Claude Code and Codex inside Disnodo
// and records the OSC 7501 states they report. It spends the developer's
// quota, so it runs only with their consent: DISNODO_LIVE_AGENTS=1.
//
// Each agent is asked to create a file in a temporary directory outside the
// repository, which needs approval. The test declines and quits the agent.
// It never answers a folder-trust prompt; it quits there instead.
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { ProgramRecord } from '../src/shared/terminal';
import { launchApp } from './launch';
import { openTerminal, terminalText, typeInTerminal } from './ui';
import { addProject, createRepo, createWorkspace } from './workspace';

test.skip(!process.env['DISNODO_LIVE_AGENTS'], 'runs real signed-in agents; needs consent');

// Variables from a Claude Code session running these tests would make the
// agent under test act as that session's child.
for (const key of Object.keys(process.env)) {
  if (key.startsWith('CLAUDE')) Reflect.deleteProperty(process.env, key);
}

const prompt = (dir: string) =>
  `Run exactly this shell command and nothing else: touch ${join(dir, 'disnodo-live-check')}`;
const agents = [
  {
    name: 'claude',
    // The cheapest model: status reports come from the client, not the model.
    command: (dir: string) => `claude --model haiku --permission-mode default '${prompt(dir)}'`,
    exit: '/exit',
  },
  {
    name: 'codex',
    // A read-only sandbox blocks the write, so Codex must ask to run it outside.
    command: (dir: string) => `codex -a on-request -s read-only '${prompt(dir)}'`,
    exit: '/quit',
  },
];

/** Polls session info and logs each change of a record's state, in order. */
function recordStates(page: Page) {
  const log: string[] = [];
  const last = new Map<string, string>();
  let current: readonly ProgramRecord[] = [];
  const timer = setInterval(() => {
    void page
      .evaluate(() => window.disnodo.terminal.list().then(([session]) => session?.programs ?? []))
      .then((programs) => {
        current = programs;
        for (const record of programs) {
          const id = record.id || '(root)';
          const state = record.state === 'blocked' ? `blocked:${record.kind ?? '?'}` : record.state;
          if (last.get(id) === state) continue;
          last.set(id, state);
          log.push(`${id}=${state}`);
        }
        for (const id of last.keys()) {
          if (programs.some((record) => (record.id || '(root)') === id)) continue;
          last.delete(id);
          log.push(`${id}=gone`);
        }
      })
      .catch(() => undefined);
  }, 100);
  return {
    log,
    current: () => current,
    stop: () => {
      clearInterval(timer);
    },
  };
}

/** True once the last non-empty row is a bare bash prompt, so the agent has exited. */
function atShellPrompt(page: Page): Promise<boolean> {
  return page.locator('[data-testid="terminal"]:visible .xterm-rows > div').evaluateAll((rows) => {
    const text = rows.map((row) => row.textContent.replaceAll(' ', ' ').trimEnd());
    return /^bash-[\d.]+\$$/.test(text.filter(Boolean).at(-1) ?? '');
  });
}

for (const agent of agents) {
  test(`${agent.name} reports its state while it asks for approval`, async () => {
    test.setTimeout(240_000);
    const testInfo = test.info();
    const dir = await mkdtemp(join(tmpdir(), 'disnodo-live-'));
    // Not launchWorkspace, whose stand-ins would shadow the real agents.
    const repo = await createRepo();
    const launched = await launchApp();
    const { window: page } = launched;
    await createWorkspace(page, await addProject(launched, repo.root), 'Live');
    await openTerminal(page);
    const states = recordStates(page);
    try {
      await typeInTerminal(page, agent.command(dir));
      await expect
        .poll(() => states.current().some((record) => record.state === 'blocked'), {
          timeout: 150_000,
        })
        .toBe(true);
      const screen = await terminalText(page);
      await testInfo.attach('screen-while-blocked', { body: screen });

      if (states.current().some((record) => record.id.includes('trust'))) {
        // A folder-trust prompt: leave it unanswered and quit.
        await page.keyboard.press('Control+c');
        await page.keyboard.press('Control+c');
      } else {
        // An approval prompt: decline it, wait for the turn to end, and quit.
        await page.keyboard.press('Escape');
        await expect
          .poll(() => states.current().every((record) => record.state !== 'blocked'), {
            timeout: 60_000,
          })
          .toBe(true);
        await page.keyboard.type(agent.exit);
        await page.keyboard.press('Enter');
      }
      await expect.poll(() => atShellPrompt(page), { timeout: 30_000 }).toBe(true);
      await expect
        .poll(() => states.current().every((r) => r.state !== 'working' && r.state !== 'blocked'))
        .toBe(true);
    } finally {
      // Quit an agent a failed step left running, so the app closes without asking.
      if (!(await atShellPrompt(page).catch(() => true))) {
        await page.keyboard.press('Control+c');
        await page.keyboard.press('Control+c');
        await expect
          .poll(() => atShellPrompt(page), { timeout: 10_000 })
          .toBe(true)
          .catch(() => undefined);
      }
      states.stop();
      console.log(`${agent.name}: ${states.log.join(' -> ')}`);
      await testInfo.attach('states', { body: states.log.join('\n') });
      await testInfo.attach('screen-at-end', { body: await terminalText(page).catch(() => '') });
      await launched.close();
      await repo.remove();
      const created = await readdir(dir);
      await rm(dir, { recursive: true, force: true });
      expect(created, 'the declined command must not have run').toEqual([]);
    }
    // Past a trust prompt, the agent must also have worked and asked for approval.
    const stoppedAtTrust = states.log.some((entry) => entry.includes('trust='));
    const expected = stoppedAtTrust ? ['=blocked'] : ['=working', '=blocked:permission'];
    for (const state of expected) {
      expect(
        states.log.some((entry) => entry.includes(state)),
        state,
      ).toBe(true);
    }
  });
}
