/** Windowed editors whose launcher takes a folder. */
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

export interface EditorChoice {
  readonly found: readonly EditorInfo[];
  /** Null also when the chosen one is gone. */
  readonly chosen: EditorId | null;
}
