import { once } from 'node:events';
import { expect, type ElectronApplication } from '@playwright/test';
import type { LaunchedApp } from './launch';

/** Answers every confirmation dialog with button `response` and records what was asked. */
export const answerConfirmations = (app: ElectronApplication, response: number) =>
  app.evaluate(({ dialog }, answer) => {
    const asked: string[] = [];
    const stub = (...args: unknown[]) => {
      const options = args.at(-1) as Electron.MessageBoxOptions;
      asked.push(options.message);
      return Promise.resolve({ response: answer, checkboxChecked: false });
    };
    dialog.showMessageBox = stub;
    (globalThis as { asked?: string[] }).asked = asked;
  }, response);
export const askedConfirmations = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as { asked?: string[] }).asked ?? []);

/**
 * Quits through the app's own path, answering any confirmation with "quit",
 * and resolves once the process has exited cleanly.
 */
export async function quitApp({ app }: Pick<LaunchedApp, 'app'>): Promise<void> {
  await answerConfirmations(app, 0);
  const exited = once(app.process(), 'exit');
  // Deferred, so the evaluation returns before the app starts exiting.
  await app.evaluate(({ app: electronApp }) => {
    setImmediate(() => {
      electronApp.quit();
    });
  });
  expect(await exited).toEqual([0, null]);
}
