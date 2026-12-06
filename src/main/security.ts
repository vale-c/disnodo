import { app, session } from 'electron';
import { originOf } from '@shared/origin';

/**
 * Defaults applied to every web contents the app creates, including previews:
 * no new windows and no <webview> tags. Navigation rules are per surface.
 */
export function applyGlobalWebContentsPolicy(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-attach-webview', (event) => {
      event.preventDefault();
    });
  });
}

/** Clipboard access is the only permission the application renderer needs. */
const appPermissions = new Set(['clipboard-read', 'clipboard-sanitized-write']);

/** Restricts the default session, which hosts only the application renderer. */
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
