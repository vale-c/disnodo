/**
 * The editors Disnodo can open a workspace's folder in. Each is a windowed program whose
 * launcher takes a folder, so none needs a terminal.
 */
export const editorNames = {
  vscode: 'VS Code',
  'vscode-insiders': 'VS Code Insiders',
  vscodium: 'VSCodium',
  cursor: 'Cursor',
  windsurf: 'Windsurf',
  zed: 'Zed',
  sublime: 'Sublime Text',
  idea: 'IntelliJ IDEA',
  webstorm: 'WebStorm',
  pycharm: 'PyCharm',
  goland: 'GoLand',
  rustrover: 'RustRover',
} as const;

export type EditorId = keyof typeof editorNames;

export const editorIds = Object.keys(editorNames) as [EditorId, ...EditorId[]];

export interface EditorInfo {
  readonly id: EditorId;
  readonly name: string;
}

/** The editors found on the login shell's PATH, and the one the user last chose among them. */
export interface EditorChoice {
  readonly found: readonly EditorInfo[];
  /** Null until the user opens a workspace in one, and when the chosen one is no longer found. */
  readonly chosen: EditorId | null;
}
