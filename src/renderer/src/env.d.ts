import type { DisnodoApi } from '../../preload/api';

declare global {
  interface Window {
    readonly disnodo: DisnodoApi;
  }
}
