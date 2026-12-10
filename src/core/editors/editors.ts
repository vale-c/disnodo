import { spawn } from 'node:child_process';
import { editorNames, type EditorId, type EditorInfo } from '@shared/editor';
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

export interface FoundEditor extends EditorInfo {
  readonly file: string;
}

export async function availableEditors(env: NodeJS.ProcessEnv): Promise<FoundEditor[]> {
  const found: FoundEditor[] = [];
  for (const [id, commands] of Object.entries(editorCommands) as [EditorId, string[]][]) {
    for (const command of commands) {
      const file = await findOnPath(env, command);
      if (!file) continue;
      found.push({ id, name: editorNames[id], file });
      break;
    }
  }
  return found;
}

export function chosenEditor(
  stored: string | undefined,
  found: readonly EditorInfo[],
): EditorId | null {
  return found.find((editor) => editor.id === stored)?.id ?? null;
}

/** Starts the user's own editor, which outlives the app. No shell, and an absolute folder so it cannot read as an option. */
export function openFolder(
  editor: FoundEditor,
  folder: string,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(editor.file, [folder], {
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
