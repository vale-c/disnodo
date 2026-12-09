/** electron-vite copies a file imported with `?asset` into the build and resolves to its path. */
declare module '*?asset' {
  const path: string;
  export default path;
}

/** The app's version and commit, set at build time. */
declare const __DISNODO_BUILD__: { readonly version: string; readonly commit: string };
