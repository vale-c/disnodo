import type { DisnodoApi } from '../../preload/api';

declare global {
  const __DISNODO_BUILD__: { readonly version: string; readonly commit: string };

  interface Window {
    readonly disnodo: DisnodoApi;
  }
}
