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

export interface EditorAvailability {
  readonly found: readonly EditorId[];
  readonly preferred: EditorId | null;
}
