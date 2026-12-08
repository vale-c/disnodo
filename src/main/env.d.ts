/** electron-vite copies a file imported with `?asset` into the build and resolves to its path. */
declare module '*?asset' {
  const path: string;
  export default path;
}
