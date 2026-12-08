import { WebContentsView, session, type BrowserWindow } from 'electron';
import { commandForKey, type CommandId, type Platform } from '@shared/keymap';
import { originOf } from '@shared/origin';
import type { PreviewBounds, PreviewState } from '@shared/preview';

const platform: Platform =
  process.platform === 'darwin' || process.platform === 'linux' || process.platform === 'win32'
    ? process.platform
    : 'other';

const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Previews show local development services only. */
export function isPreviewableUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      loopbackHosts.has(parsed.hostname)
    );
  } catch {
    return false;
  }
}

const securedPartitions = new Set<string>();

/** A world id of our own, apart from the page's (0) and Electron's. */
const emptyCheckWorld = 1_001;
const emptyDocument = `(() => {
  const body = document.body;
  return !body || (body.innerText.trim() === '' && !body.querySelector('img, svg, canvas, video, iframe'));
})()`;

/**
 * Preview pages get nothing: no permissions, no downloads. Applied once per
 * partition, before any page loads in it.
 */
function securePartition(partition: string): void {
  if (securedPartitions.has(partition)) return;
  securedPartitions.add(partition);
  const previewSession = session.fromPartition(partition);
  previewSession.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false);
  });
  previewSession.setPermissionCheckHandler(() => false);
  previewSession.setDevicePermissionHandler(() => false);
  previewSession.on('will-download', (event) => {
    event.preventDefault();
  });
}

/** A page to preview, and the browser partition it loads in. */
export interface PreviewTarget {
  readonly url: string;
  /** One per workspace, so workspaces never share cookies or storage. */
  readonly partition: string;
}

/**
 * The embedded browser for the shown workspace's running service. The native
 * view is created lazily, the first time there is both a target and a place
 * to show it, in the target's own session partition, with no preload and no
 * privileges. Top-level navigation is pinned to the target's origin. A target
 * in another partition replaces the view.
 */
export class PreviewController {
  readonly #window: BrowserWindow;
  readonly #onChange: () => void;
  readonly #onCommand: (command: CommandId) => void;
  #view: WebContentsView | undefined;
  #target: PreviewTarget | null = null;
  #bounds: PreviewBounds | null = null;
  /** The main frame's HTTP status from its last navigation. */
  #status: { readonly code: number; readonly text: string } | undefined;
  #state: PreviewState = { target: null, url: null, title: '', loading: false, error: null };

  constructor(
    window: BrowserWindow,
    callbacks: { onChange: () => void; onCommand: (command: CommandId) => void },
  ) {
    this.#window = window;
    this.#onChange = callbacks.onChange;
    this.#onCommand = callbacks.onCommand;
  }

  get state(): PreviewState {
    return this.#state;
  }

  /** Shows `target`; the same target again changes nothing. */
  setTarget(target: PreviewTarget | null): void {
    const current = this.#target;
    if (current?.url === target?.url && current?.partition === target?.partition) return;
    if (target !== null && !isPreviewableUrl(target.url)) {
      throw new Error(`Refusing to preview a non-local URL: ${target.url}`);
    }
    this.#target = target;
    this.#update({
      target: target?.url ?? null,
      url: null,
      title: '',
      loading: false,
      error: null,
    });
    if (target === null || target.partition !== current?.partition) {
      this.#destroyView();
      this.#ensureView();
    } else if (this.#view) {
      void this.#view.webContents.loadURL(target.url);
    } else {
      this.#ensureView();
    }
  }

  /** Places the native view over the renderer's preview area; null hides it. */
  setBounds(bounds: PreviewBounds | null): void {
    this.#bounds = bounds;
    if (bounds) this.#ensureView();
    if (!this.#view) return;
    if (bounds) this.#view.setBounds(roundBounds(bounds));
    this.#view.setVisible(bounds !== null);
  }

  reload(): void {
    this.#view?.webContents.reload();
  }

  /** A still image of the page, shown in place of the native view while it is hidden. */
  async capture(): Promise<string | null> {
    const view = this.#view;
    if (!view?.getVisible()) return null;
    const image = await view.webContents.capturePage();
    return image.isEmpty() ? null : image.toDataURL();
  }

  toggleDevTools(): void {
    const contents = this.#view?.webContents;
    if (!contents) return;
    if (contents.isDevToolsOpened()) contents.closeDevTools();
    else contents.openDevTools({ mode: 'detach' });
  }

  dispose(): void {
    this.#destroyView();
  }

  #ensureView(): void {
    const target = this.#target;
    if (this.#view || target === null || this.#bounds === null) return;
    securePartition(target.partition);
    const view = new WebContentsView({
      webPreferences: {
        partition: target.partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: false,
      },
    });
    const contents = view.webContents;
    this.#status = undefined;
    // Frames inside the page may go anywhere a direct load could; only the page itself is pinned.
    const pinToTarget = (event: Electron.Event<{ url: string; isMainFrame: boolean }>) => {
      const current = this.#state.target;
      if (!event.isMainFrame) return;
      if (current === null || originOf(event.url) !== originOf(current)) event.preventDefault();
    };
    // Application shortcuts keep working while the page has focus.
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const command = commandForKey(
        {
          code: input.code,
          ctrl: input.control,
          meta: input.meta,
          shift: input.shift,
          alt: input.alt,
        },
        platform,
      );
      if (!command) return;
      event.preventDefault();
      this.#onCommand(command);
    });
    contents.on('will-navigate', pinToTarget);
    contents.on('will-redirect', pinToTarget);
    contents.on('did-start-loading', () => {
      this.#update({ loading: true, error: null });
    });
    contents.on('did-stop-loading', () => {
      this.#update({ loading: false, url: contents.getURL(), title: contents.getTitle() });
      void this.#reportEmptyErrorPage(contents);
    });
    contents.on('page-title-updated', (_event, title) => {
      this.#update({ title });
    });
    contents.on('did-navigate', (_event, url, code, statusText) => {
      this.#status = { code, text: statusText };
      this.#update({ url });
    });
    contents.on('render-process-gone', (_event, details) => {
      this.#update({ loading: false, error: `The page stopped unexpectedly (${details.reason})` });
    });
    contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      // -3 is ERR_ABORTED: a navigation superseded by another, not a failure.
      if (isMainFrame && code !== -3) this.#update({ error: `${description} (${url})` });
    });

    this.#window.contentView.addChildView(view);
    view.setBounds(roundBounds(this.#bounds));
    this.#view = view;
    void contents.loadURL(target.url);
  }

  /**
   * An HTTP error with nothing in it renders as a white page, and no load
   * fails, so the status is reported as the error instead. A server that is
   * not the app, such as a storage emulator, answers like that.
   */
  async #reportEmptyErrorPage(contents: Electron.WebContents): Promise<void> {
    const answered = this.#status;
    if (!answered || answered.code < 400) return;
    // An isolated world, so the page's own scripts cannot change the answer.
    const empty: unknown = await contents
      .executeJavaScriptInIsolatedWorld(emptyCheckWorld, [{ code: emptyDocument }])
      .catch(() => false);
    if (empty !== true || this.#view?.webContents !== contents || this.#status !== answered) return;
    const host = new URL(contents.getURL()).host;
    const reply = [String(answered.code), answered.text].filter(Boolean).join(' ');
    this.#update({
      error: `${host} answered ${reply} with an empty page. It may not be your app: the output shows where your app listens.`,
    });
  }

  #destroyView(): void {
    const view = this.#view;
    if (!view) return;
    this.#view = undefined;
    // The window is already destroyed when this runs from its 'closed' event.
    if (!this.#window.isDestroyed()) this.#window.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }

  #update(patch: Partial<PreviewState>): void {
    this.#state = { ...this.#state, ...patch };
    this.#onChange();
  }
}

function roundBounds(bounds: PreviewBounds): Electron.Rectangle {
  const x = Math.round(bounds.x);
  const y = Math.round(bounds.y);
  return {
    x,
    y,
    width: Math.max(0, Math.round(bounds.x + bounds.width) - x),
    height: Math.max(0, Math.round(bounds.y + bounds.height) - y),
  };
}
