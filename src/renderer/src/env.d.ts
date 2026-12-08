import type { DisnodoApi } from '../../preload/api';

declare global {
  /** The version and short commit this build was made from; see electron.vite.config.ts. */
  const __DISNODO_BUILD__: { readonly version: string; readonly commit: string };

  interface Window {
    readonly disnodo: DisnodoApi;
  }
}
