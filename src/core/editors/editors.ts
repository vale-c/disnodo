import { spawn } from 'node:child_process';
import { editorIds, type EditorId } from '@shared/editor';
import { childEnvironment } from '../process/environment';
import { findOnPath } from '../process/path';

/** Launcher names per editor; `zeditor` first because `zed` is taken by another program on some systems. */
const editorCommands: Readonly<Record<EditorId, readonly string[]>> = {
  vscode: ['code'],
  'vscode-insiders': ['code-insiders'],
  vscodium: ['codium'],
  cursor: ['cursor'],
  windsurf: ['windsurf'],
  zed: ['zeditor', 'zed'],
  sublime: ['subl'],
  idea: ['idea'],
  webstorm: ['webstorm'],
  pycharm: ['pycharm'],
  goland: ['goland'],
  rustrover: ['rustrover'],
};

export async function availableEditors(env: NodeJS.ProcessEnv): Promise<EditorId[]> {
  const found: EditorId[] = [];
  for (const id of editorIds) {
    if (await editorLauncher(env, id)) found.push(id);
  }
  return found;
}

export async function editorLauncher(
  env: NodeJS.ProcessEnv,
  id: EditorId,
): Promise<string | undefined> {
  for (const command of editorCommands[id]) {
    const file = await findOnPath(env, command);
    if (file) return file;
  }
  return undefined;
}

/** Starts the user's own editor, which outlives the app. No shell, and an absolute folder so it cannot read as an option. */
export function openFolder(
  launcher: string,
  folder: string,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(launcher, [folder], {
      cwd: folder,
      env: childEnvironment(env),
      detached: true,
      stdio: 'ignore',
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}
