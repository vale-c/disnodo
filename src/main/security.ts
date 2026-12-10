import { app, session } from 'electron';
import { originOf } from '@shared/origin';

/** Every web contents, previews included: no new windows, no <webview>. */
export function applyGlobalWebContentsPolicy(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-attach-webview', (event) => {
      event.preventDefault();
    });
  });
}

/** Terminal copy is the only permission the renderer needs. */
const appPermissions = new Set(['clipboard-sanitized-write']);

export function applyAppSessionPolicy(rendererOrigin: string): void {
  const isAppOrigin = (url: string | undefined): boolean =>
    url !== undefined && originOf(url) === rendererOrigin;

  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => {
    callback(appPermissions.has(permission) && isAppOrigin(contents.getURL()));
  });
  session.defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin) => {
    return appPermissions.has(permission) && isAppOrigin(requestingOrigin);
  });
}
