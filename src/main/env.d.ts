/** electron-vite copies the file into the build and resolves to its path. */
declare module '*?asset' {
  const path: string;
  export default path;
}

declare const __DISNODO_BUILD__: { readonly version: string; readonly commit: string };
