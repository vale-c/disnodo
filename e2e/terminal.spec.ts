import { readdirSync, readlinkSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { launchWorkspace } from './workspace';
import {
  isProcessAlive,
  terminalText,
  testShellEnv as shellEnv,
  typeInTerminal,
  waitForTerminal,
} from './terminal-helpers';

test('runs commands in a real shell @smoke', async () => {
  const launched = await launchWorkspace(shellEnv);
  try {
    const { window: page } = launched;
    await typeInTerminal(page, 'echo disnodo-$((6*7)) && pwd');
    await waitForTerminal(page, /disnodo-42/);
    // Terminals open in the workspace's own worktree, not the project's checkout.
    await expect.poll(() => terminalText(page)).toContain(launched.worktree);
  } finally {
    await launched.close();
  }
});

test('Ctrl+C from the keyboard interrupts the running command', async () => {
  const launched = await launchWorkspace(shellEnv);
  try {
    const { window: page } = launched;
    await typeInTerminal(page, 'echo sleeping-$((40 + 2)); sleep 30');
    await waitForTerminal(page, /sleeping-42/);
    await page.keyboard.press('Control+c');
    // The shell reports an interrupted command as 128 + SIGINT.
    await typeInTerminal(page, 'echo status-$?');
    await waitForTerminal(page, /status-130/);
  } finally {
    await launched.close();
  }
});

test('the PTY sees the size the terminal renders, before and after a resize', async () => {
  const launched = await launchWorkspace(shellEnv);
  try {
    const { app, window: page } = launched;
    const measure = async (marker: string) => {
      await typeInTerminal(page, `echo ${marker} $(stty size)`);
      const [, rows, cols] = await waitForTerminal(page, new RegExp(`${marker} (\\d+) (\\d+)`));
      const [session] = await page.evaluate(() => window.disnodo.terminal.list());
      const renderedRows = await page
        .locator('[data-testid="terminal"]:visible .xterm-rows > div')
        .count();
      return {
        stty: { rows: Number(rows), cols: Number(cols) },
        session: session!.size,
        renderedRows,
      };
    };

    const setWindowSize = (width: number, height: number) =>
      app.evaluate(
        ({ BrowserWindow }, [w, h]) => {
          BrowserWindow.getAllWindows()[0]!.setSize(w, h);
        },
        [width, height] as const,
      );
    const sessionSize = async () =>
      (await page.evaluate(() => window.disnodo.terminal.list()))[0]?.size;
    /** Waits until the renderer has finished fitting the terminal to the window. */
    const settledSize = async () => {
      let previous: unknown;
      await expect
        .poll(async () => {
          const size = await sessionSize();
          const current = size && `${size.cols}x${size.rows}`;
          const settled = current !== undefined && current === previous;
          previous = current;
          return settled;
        })
        .toBe(true);
    };

    await page.locator('[data-testid="terminal"] textarea').waitFor();
    await settledSize();
    const initial = await sessionSize();
    await setWindowSize(1200, 800);
    await expect.poll(sessionSize).not.toEqual(initial);
    await settledSize();
    const before = await measure('size-a');
    expect(before.stty).toEqual(before.session);
    expect(before.renderedRows).toBe(before.stty.rows);

    await setWindowSize(900, 600);
    await expect.poll(sessionSize).not.toEqual(before.session);
    await settledSize();

    const after = await measure('size-b');
    expect(after.stty).toEqual(after.session);
    expect(after.renderedRows).toBe(after.stty.rows);
    expect(after.stty.cols).toBeLessThan(before.stty.cols);
  } finally {
    await launched.close();
  }
});

test('the terminal settles at one size instead of resizing in a loop', async () => {
  const launched = await launchWorkspace(shellEnv);
  try {
    const { app, window: page } = launched;
    await typeInTerminal(page, 'echo settled');
    await waitForTerminal(page, /settled/);
    const resizes = await app.evaluate(async ({ ipcMain }) => {
      let count = 0;
      const listener = () => count++;
      ipcMain.on('terminal:resize', listener);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      ipcMain.off('terminal:resize', listener);
      return count;
    });
    expect(resizes).toBe(0);
  } finally {
    await launched.close();
  }
});

test('a renderer reload reattaches to the same live shell', async () => {
  const launched = await launchWorkspace(shellEnv);
  try {
    const { window: page } = launched;
    await typeInTerminal(page, 'export DISNODO_MARK=kept-42; echo shell-pid-$$');
    const [, pid] = await waitForTerminal(page, /shell-pid-(\d+)/);

    await page.reload();
    await page.locator('[data-testid="terminal"] textarea').waitFor();
    // The screen from before the reload is replayed from the runtime mirror.
    await waitForTerminal(page, new RegExp(`shell-pid-${pid}`));

    await typeInTerminal(page, 'echo after-$$-$DISNODO_MARK');
    await waitForTerminal(page, new RegExp(`after-${pid}-kept-42`));
    const sessions = await page.evaluate(() => window.disnodo.terminal.list());
    expect(sessions).toHaveLength(1);
  } finally {
    await launched.close();
  }
});

test('text after an emoji lands where the program put it, before and after a reload', async () => {
  const launched = await launchWorkspace(shellEnv);
  try {
    const { window: page } = launched;
    const firstRow = () =>
      page
        .locator('[data-testid="terminal"] .xterm-rows > div')
        .first()
        .evaluate((row) => row.textContent.replace(/\s+$/u, ''));
    // Clear, print 😀 as octal UTF-8, then put X in column 3, right after a two-cell emoji.
    await typeInTerminal(page, "printf '\\033[2J\\033[H\\360\\237\\230\\200\\033[1;3HX\\033[4;1H'");
    await expect.poll(firstRow).toBe('😀X');

    await page.reload();
    await page.locator('[data-testid="terminal"] textarea').waitFor();
    await expect.poll(firstRow).toBe('😀X');
  } finally {
    await launched.close();
  }
});

test('quitting the app ends its shells @smoke', async () => {
  const launched = await launchWorkspace(shellEnv);
  const { window: page } = launched;
  await typeInTerminal(page, 'echo shell-pid-$$');
  const [, pid] = await waitForTerminal(page, /shell-pid-(\d+)/);
  expect(isProcessAlive(Number(pid))).toBe(true);
  await launched.close();
  await expect.poll(() => isProcessAlive(Number(pid))).toBe(false);
});

test('killing the runtime process hangs up its shells', async () => {
  const launched = await launchWorkspace(shellEnv);
  const { app, window: page } = launched;
  await typeInTerminal(page, 'echo shell-pid-$$');
  const [, pid] = await waitForTerminal(page, /shell-pid-(\d+)/);
  const mainPid = app.process().pid!;
  process.kill(mainPid, 'SIGKILL');
  await expect.poll(() => isProcessAlive(Number(pid)), { timeout: 10_000 }).toBe(false);
  await launched.close().catch(() => undefined);
});

test("a shell inherits the terminal and none of the app's own open files", async () => {
  test.skip(process.platform !== 'linux', 'reads /proc');
  const launched = await launchWorkspace(shellEnv);
  try {
    const { window: page } = launched;
    await typeInTerminal(page, 'echo shell-pid-$$');
    const [, pid] = await waitForTerminal(page, /shell-pid-(\d+)/);
    // Anything else would be Electron's: profile databases, IPC sockets, its stdout pipe.
    // Programs started from the terminal, daemons included, would keep them open.
    const fds = readdirSync(`/proc/${pid}/fd`).map((fd) => readlinkSync(`/proc/${pid}/fd/${fd}`));
    expect(fds.filter((target) => !target.startsWith('/dev/pts/'))).toEqual([]);
  } finally {
    await launched.close();
  }
});

test('plain Ctrl+R reaches the shell instead of reloading the window', async () => {
  const launched = await launchWorkspace(shellEnv);
  try {
    const { app, window: page } = launched;
    // No application menu, so no accelerator can claim Ctrl+R before the page sees it.
    if (process.platform !== 'darwin') {
      expect(await app.evaluate(({ Menu }) => Menu.getApplicationMenu())).toBeNull();
    }
    await typeInTerminal(page, 'echo history-$((40 + 2))');
    await waitForTerminal(page, /history-42/);
    await page.keyboard.press('Control+r');
    await page.keyboard.type('history-');
    await waitForTerminal(page, /reverse-i-search\)`history-'/);
    await page.keyboard.press('Control+c');
  } finally {
    await launched.close();
  }
});

test('a full-screen program still gets the mouse reports it asked for after a reload', async () => {
  const launched = await launchWorkspace(shellEnv);
  try {
    const { window: page } = launched;
    // SGR mouse reporting on, then read one click report up to its final M.
    await typeInTerminal(
      page,
      `printf '\\e[?1000h\\e[?1006h'; read -rsd M report; printf '\\e[?1000l\\e[?1006l'; printf 'got:%q\\n' "$report"`,
    );
    await expect
      .poll(() =>
        page.evaluate(() =>
          document.querySelector('.xterm')?.classList.contains('enable-mouse-events'),
        ),
      )
      .toBe(true);

    await page.reload();
    const screen = page.locator('[data-testid="terminal"]:visible .xterm-screen');
    await screen.waitFor();
    await expect
      .poll(() =>
        page.evaluate(() =>
          document.querySelector('.xterm')?.classList.contains('enable-mouse-events'),
        ),
      )
      .toBe(true);
    const box = (await screen.boundingBox())!;
    await page.mouse.click(box.x + 100, box.y + 60);
    // An SGR press report: ESC [ < button ; column ; row.
    await waitForTerminal(page, /got:\$'\\E\[<0;\d+;\d+'/);
  } finally {
    await launched.close();
  }
});

test('a crashed window reloads and reattaches to the same shell', async () => {
  const launched = await launchWorkspace(shellEnv);
  try {
    const { app, window: page } = launched;
    await typeInTerminal(page, 'echo shell-pid-$$');
    const [, pid] = await waitForTerminal(page, /shell-pid-(\d+)/);
    const rendererPid = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.webContents.getOSProcessId(),
    );
    process.kill(rendererPid, 'SIGKILL');

    // Playwright retires a crashed Page for good, so the reloaded page is
    // read and driven through its WebContents instead.
    const inReloadedPage = (script: string): Promise<unknown> =>
      app.evaluate(
        ({ BrowserWindow }, code) =>
          BrowserWindow.getAllWindows()[0]!.webContents.executeJavaScript(code),
        script,
      );
    // Empty while the page is still reloading and has no frame to run in.
    const reloadedText = (): Promise<string> =>
      inReloadedPage(
        `document.querySelector('[data-testid="terminal"] .xterm-rows')?.textContent ?? ''`,
      ).then(String, () => '');

    await expect.poll(reloadedText).toContain(`shell-pid-${pid}`);
    await inReloadedPage(`window.disnodo.terminal.list().then(([session]) =>
      window.disnodo.terminal.input(session.id, 'echo again-$$\\r'))`);
    await expect.poll(reloadedText).toContain(`again-${pid}`);
  } finally {
    await launched.close();
  }
});
