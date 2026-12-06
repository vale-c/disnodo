/** The narrow API the preload script exposes to the renderer as `window.disnodo`. */
export interface DisnodoApi {
  readonly platform: 'darwin' | 'linux' | 'win32' | 'other';
}
