import { WebContentsView, session, type BrowserWindow } from 'electron';
import { commandForKey, type CommandId, type Platform } from '@shared/keymap';
import { formatInspectPrompt } from '@shared/inspect';
import { originOf } from '@shared/origin';
import {
  isPreviewableUrl,
  recordError,
  type PreviewBounds,
  type PreviewState,
  type Viewport,
} from '@shared/preview';
import { PreviewInspector } from './preview-inspect';

const platform: Platform =
  process.platform === 'darwin' || process.platform === 'linux' || process.platform === 'win32'
    ? process.platform
    : 'other';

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
  #inspector: PreviewInspector | undefined;
  #target: PreviewTarget | null = null;
  #bounds: PreviewBounds | null = null;
  /** The main frame's HTTP status from its last navigation. */
  #status: { readonly code: number; readonly text: string } | undefined;
  #state: PreviewState = {
    target: null,
    url: null,
    title: '',
    loading: false,
    error: null,
    canGoBack: false,
    canGoForward: false,
    errors: [],
    inspect: { kind: 'off' },
  };
  /** Errors recorded since the renderer was last told; a page logging in a loop is told of in batches. */
  #errorsPending: NodeJS.Timeout | undefined;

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
      canGoBack: false,
      canGoForward: false,
      errors: [],
      inspect: { kind: 'off' },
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
    if (bounds) {
      this.#view.setBounds(roundBounds(bounds));
      this.#applyZoom();
    }
    this.#view.setVisible(bounds !== null);
  }

  /** Loads `target`, even when it is the one shown, as an address entered again does. */
  open(target: PreviewTarget): void {
    const current = this.#target;
    if (this.#view && current?.url === target.url && current.partition === target.partition) {
      void this.#view.webContents.loadURL(target.url);
      return;
    }
    this.setTarget(target);
  }

  back(): void {
    const history = this.#view?.webContents.navigationHistory;
    if (history?.canGoBack()) history.goBack();
  }

  forward(): void {
    const history = this.#view?.webContents.navigationHistory;
    if (history?.canGoForward()) history.goForward();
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

  /** Forgets the page's errors, as a new load does. */
  clearErrors(): void {
    this.#update({ errors: [] });
  }

  toggleDevTools(): void {
    const contents = this.#view?.webContents;
    if (!contents) return;
    if (contents.isDevToolsOpened()) contents.closeDevTools();
    else {
      // DevTools brings its own inspector; the two would fight over the page.
      this.#inspector?.stop();
      contents.openDevTools({ mode: 'detach' });
    }
  }

  /** Starts or ends picking an element in the page to tell the agent about. */
  async inspect(on: boolean): Promise<void> {
    const inspector = this.#inspector;
    if (!on) {
      inspector?.stop();
      return;
    }
    if (!inspector) throw new Error('No page is shown to inspect.');
    await inspector.start();
  }

  /**
   * The message for the agent about the picked element, with the developer's note; its
   * screenshot is saved under `checkout`. Inspection ends once it is written.
   */
  async inspectPrompt(note: string, viewport: Viewport, checkout: string): Promise<string> {
    const taken = await this.#inspector?.take(checkout);
    if (!taken) throw new Error('Pick an element first.');
    const url = this.#state.url ?? this.#state.target ?? '';
    return formatInspectPrompt({
      note,
      url,
      viewport,
      element: taken.details,
      screenshot: taken.screenshot,
      errors: this.#state.errors,
    });
  }

  dispose(): void {
    clearTimeout(this.#errorsPending);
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
    const inspector = new PreviewInspector(contents, (inspect) => {
      if (this.#inspector !== inspector) return;
      this.#update({ inspect });
      // The note is typed in the window, beside the page.
      if (inspect.kind === 'picked' && !this.#window.isDestroyed())
        this.#window.webContents.focus();
    });
    this.#inspector = inspector;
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
      if (input.code === 'Escape' && inspector.active) {
        event.preventDefault();
        inspector.stop();
        return;
      }
      // The browser's own keys for history: Alt+arrows, and Cmd+[ and ] on macOS.
      const step =
        (input.alt && input.code === 'ArrowLeft') || (input.meta && input.code === 'BracketLeft')
          ? -1
          : (input.alt && input.code === 'ArrowRight') ||
              (input.meta && input.code === 'BracketRight')
            ? 1
            : 0;
      if (step !== 0 && !input.control && !input.shift) {
        event.preventDefault();
        if (step < 0) this.back();
        else this.forward();
        return;
      }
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
      this.#update({
        loading: false,
        url: contents.getURL(),
        title: contents.getTitle(),
        canGoBack: contents.navigationHistory.canGoBack(),
        canGoForward: contents.navigationHistory.canGoForward(),
      });
      void this.#reportEmptyErrorPage(contents);
    });
    contents.on('page-title-updated', (_event, title) => {
      this.#update({ title });
    });
    const navigated = (url: string) => {
      this.#update({
        url,
        canGoBack: contents.navigationHistory.canGoBack(),
        canGoForward: contents.navigationHistory.canGoForward(),
      });
    };
    contents.on('did-navigate', (_event, url, code, statusText) => {
      this.#status = { code, text: statusText };
      // A new document, or the same one reloaded: what the old one logged no longer applies,
      // and what was picked in it is gone.
      inspector.stop();
      this.#state = { ...this.#state, errors: [] };
      navigated(url);
      this.#applyZoom();
    });
    contents.on('dom-ready', () => {
      this.#applyZoom();
    });
    contents.on('console-message', ({ level, message, sourceId, lineNumber }) => {
      if (level !== 'error') return;
      this.#recordError(message, sourceId ? `${sourceId}:${lineNumber}` : null);
    });
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame) navigated(url);
    });
    contents.on('render-process-gone', (_event, details) => {
      const error = `The page stopped unexpectedly (${details.reason})`;
      this.#update({
        loading: false,
        error,
        errors: recordError(this.#state.errors, { message: error, source: null }),
      });
    });
    contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      // -3 is ERR_ABORTED: a navigation superseded by another, not a failure.
      if (!isMainFrame || code === -3) return;
      const error = `${description} (${url})`;
      this.#update({
        error,
        errors: recordError(this.#state.errors, {
          message: `Failed to load: ${error}`,
          source: null,
        }),
      });
    });

    this.#window.contentView.addChildView(view);
    view.setBounds(roundBounds(this.#bounds));
    this.#view = view;
    void contents.loadURL(target.url);
  }

  /** Chromium keeps zoom per origin, so it is set again whenever the page changes. */
  #applyZoom(): void {
    const contents = this.#view?.webContents;
    const zoom = this.#bounds?.zoom ?? 1;
    if (contents && !contents.isDestroyed() && Math.abs(contents.getZoomFactor() - zoom) > 0.001) {
      contents.setZoomFactor(zoom);
    }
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
    // A load that started meanwhile, a reload included, decides for itself.
    const current =
      this.#view?.webContents === contents && this.#status === answered && !contents.isLoading();
    if (empty !== true || !current) return;
    const host = new URL(contents.getURL()).host;
    const reply = [String(answered.code), answered.text].filter(Boolean).join(' ');
    this.#update({
      error: `${host} answered ${reply} with an empty page. It may not be your app: the logs show where your app listens.`,
    });
  }

  #recordError(message: string, source: string | null): void {
    this.#state = { ...this.#state, errors: recordError(this.#state.errors, { message, source }) };
    this.#errorsPending ??= setTimeout(() => {
      this.#errorsPending = undefined;
      this.#onChange();
    }, 200);
  }

  #destroyView(): void {
    const view = this.#view;
    if (!view) return;
    this.#view = undefined;
    this.#inspector?.stop();
    this.#inspector = undefined;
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
