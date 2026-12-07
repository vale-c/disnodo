import { spawn } from 'node:child_process';
import { editorNames, type EditorId, type EditorInfo } from '@shared/editor';
import { childEnvironment } from '../process/environment';
import { findOnPath } from '../process/path';

/**
 * Each editor's launcher, by the names it is installed under. Zed is `zeditor` where `zed`
 * is taken by another program, so that name is tried first.
 */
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
  /** The launcher's file. */
  readonly file: string;
}

/** The editors whose launcher is an executable on `env`'s PATH, in a stable order. */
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

/** The stored choice, while it names an editor that is found. Anything else is no choice. */
export function chosenEditor(
  stored: string | undefined,
  found: readonly EditorInfo[],
): EditorId | null {
  return found.find((editor) => editor.id === stored)?.id ?? null;
}

/**
 * Starts the editor on the folder and resolves once it has started. The editor is the
 * user's own program: Disnodo does not own it, read its output or end it, and it outlives
 * the app. The launcher is run as a file with one argument, never through a shell, and the
 * folder is an absolute path, so it cannot be read as an option.
 */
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
