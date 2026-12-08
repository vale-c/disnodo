import { mkdir, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { nativeImage, type WebContents } from 'electron';
import { z } from 'zod';
import { elementLabel, type ElementDetails, type InspectState } from '@shared/inspect';

/** Chromium's own inspect overlay, in the colours DevTools uses, so it reads at a glance. */
const highlightConfig = {
  showInfo: true,
  showAccessibilityInfo: true,
  showExtensionLines: false,
  showStyles: false,
  contentColor: { r: 111, g: 168, b: 220, a: 0.66 },
  paddingColor: { r: 147, g: 196, b: 125, a: 0.55 },
  borderColor: { r: 255, g: 229, b: 153, a: 0.66 },
  marginColor: { r: 246, g: 178, b: 107, a: 0.66 },
};

/** The picked element stays marked, more lightly, without a label over the page. */
const selectedConfig = {
  ...highlightConfig,
  showInfo: false,
  showAccessibilityInfo: false,
  contentColor: { r: 111, g: 168, b: 220, a: 0.3 },
  paddingColor: { r: 147, g: 196, b: 125, a: 0.3 },
  marginColor: { r: 246, g: 178, b: 107, a: 0.3 },
  borderColor: { r: 37, g: 99, b: 235, a: 0.9 },
};

/** The page around the element the screenshot keeps, in CSS pixels. */
const shotMargin = 48;
/** Screenshots kept per checkout; older ones are deleted as new ones are saved. */
const shotsKept = 20;

const text = (limit: number) => z.string().max(limit);
const details = z.object({
  selector: text(2_000),
  tag: text(100),
  id: text(500),
  classes: z.array(text(500)).max(50),
  text: text(1_000),
  html: text(4_000),
  rect: z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() }),
  viewport: z.object({ width: z.number(), height: z.number() }),
  styles: z.array(z.tuple([text(100), text(500)])).max(30),
  sources: z.array(text(600)).max(10),
});

/**
 * Reads what the agent needs to know about an element. It runs in an isolated world, where the
 * page's own scripts cannot see it or change what it reads; `this` is the element. Kept as source
 * so no build step rewrites it.
 */
const readElement = `function () {
  const element = this;
  const clip = (value, limit) => (value.length > limit ? value.slice(0, limit - 1) + '…' : value);
  const tag = element.localName;
  const classes = [...element.classList].map((name) => clip(name, 200)).slice(0, 20);
  const unique = (selector) => {
    try { return document.querySelectorAll(selector).length === 1; } catch { return false; }
  };
  const part = (node) => {
    let selector = CSS.escape(node.localName);
    const names = [...node.classList].filter((name) => !/\\d{3,}|^[a-z]{1,3}-[a-zA-Z0-9]{5,}$/.test(name)).slice(0, 2);
    for (const name of names) selector += '.' + CSS.escape(name);
    const parent = node.parentElement;
    if (parent) {
      const same = [...parent.children].filter((child) => child.localName === node.localName);
      if (same.length > 1) selector += ':nth-of-type(' + (same.indexOf(node) + 1) + ')';
    }
    return selector;
  };
  const path = [];
  for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
    if (node.id && unique('#' + CSS.escape(node.id))) { path.unshift('#' + CSS.escape(node.id)); break; }
    if (node.localName === 'body' || node.localName === 'html') { path.unshift(node.localName); break; }
    path.unshift(part(node));
  }
  const selector = path.join(' > ');

  const copy = element.cloneNode(true);
  const prune = (node, depth) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 8) { child.remove(); continue; }
      if (child.nodeType === 3) {
        const words = child.textContent.replace(/\\s+/g, ' ');
        if (!words.trim()) { child.remove(); continue; }
        child.textContent = clip(words, 120);
        continue;
      }
      if (child.nodeType !== 1) { child.remove(); continue; }
      for (const attribute of [...child.attributes]) {
        if (attribute.value.length > 120) child.setAttribute(attribute.name, clip(attribute.value, 120));
      }
      const opaque = ['script', 'style', 'svg', 'canvas', 'iframe'].includes(child.localName);
      if ((depth >= 2 || opaque) && child.childNodes.length > 0) child.replaceChildren('…');
      else prune(child, depth + 1);
    }
  };
  for (const attribute of [...copy.attributes]) {
    if (attribute.value.length > 300) copy.setAttribute(attribute.name, clip(attribute.value, 300));
  }
  prune(copy, 0);
  const html = clip(copy.outerHTML, 1800);

  const computed = getComputedStyle(element);
  const styles = [];
  for (const name of ['display', 'position', 'margin', 'padding', 'font', 'color', 'background-color', 'border', 'gap', 'flex', 'grid-template-columns', 'overflow', 'z-index', 'opacity']) {
    const value = computed.getPropertyValue(name);
    if (!value || (name === 'gap' && value === 'normal') || (name === 'flex' && computed.display !== 'flex' && !/flex/.test(element.parentElement ? getComputedStyle(element.parentElement).display : ''))
      || (name === 'grid-template-columns' && value === 'none') || (name === 'overflow' && value === 'visible')
      || (name === 'z-index' && value === 'auto') || (name === 'opacity' && value === '1')
      || (name === 'border' && /^0px/.test(value))) continue;
    styles.push([name, clip(value, 200)]);
  }

  const sources = [];
  const sourceAttribute = /^data-(inspector|source|loc|locator|component|file|line|v-inspector|testid|test-id|cy)/;
  for (let node = element, level = 0; node && node.nodeType === 1 && level < 6 && sources.length < 6; node = node.parentElement, level++) {
    for (const attribute of node.attributes) {
      if (sourceAttribute.test(attribute.name) && sources.length < 6) {
        sources.push(clip(attribute.name + '="' + attribute.value + '"', 300) + (level === 0 ? '' : ' (on ' + node.localName + ', ' + level + ' up)'));
      }
    }
  }

  const rect = element.getBoundingClientRect();
  return {
    selector: clip(selector, 1500),
    tag: clip(tag, 80),
    id: clip(element.id, 200),
    classes,
    text: clip((element.innerText || element.textContent || '').replace(/\\s+/g, ' ').trim(), 600),
    html,
    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    viewport: { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight },
    styles,
    sources,
  };
}`;

interface Pick {
  readonly details: ElementDetails;
  readonly png: Buffer | null;
}

/**
 * Element inspection in one preview page, through Chromium's DevTools protocol: its own
 * overlay highlights and picks, so nothing is injected into the page and the page cannot see
 * or tamper with the tool. The debugger is attached only while inspecting.
 */
export class PreviewInspector {
  readonly #contents: WebContents;
  readonly #onChange: (state: InspectState) => void;
  #state: InspectState = { kind: 'off' };
  #pick: Pick | undefined;
  /** Whether this inspector attached the debugger, and so detaches it. */
  #attached = false;
  /** Bumped by every pick and stop, so a slow read for an older pick is dropped. */
  #generation = 0;

  constructor(contents: WebContents, onChange: (state: InspectState) => void) {
    this.#contents = contents;
    this.#onChange = onChange;
    contents.debugger.on('message', (_event, method, params: { backendNodeId?: number }) => {
      if (method === 'Overlay.inspectNodeRequested' && typeof params.backendNodeId === 'number') {
        void this.#picked(params.backendNodeId);
      }
    });
    contents.debugger.on('detach', () => {
      this.#attached = false;
      this.#reset();
    });
  }

  get state(): InspectState {
    return this.#state;
  }

  get active(): boolean {
    return this.#state.kind !== 'off';
  }

  /** Highlights what the pointer is over until a click picks it; an earlier pick is let go. */
  async start(): Promise<void> {
    const debug = this.#contents.debugger;
    if (!debug.isAttached()) {
      try {
        debug.attach('1.3');
      } catch {
        throw new Error('Close the preview’s developer tools to inspect an element.');
      }
      this.#attached = true;
    }
    this.#generation++;
    this.#pick = undefined;
    await this.#send('DOM.enable');
    await this.#send('Overlay.enable');
    await this.#send('Overlay.setInspectMode', { mode: 'searchForNode', highlightConfig });
    this.#set({ kind: 'picking' });
    this.#contents.focus();
  }

  /** Ends inspection: the highlight goes and the debugger detaches. */
  stop(): void {
    if (this.#state.kind === 'off' && !this.#attached) return;
    this.#generation++;
    const debug = this.#contents.debugger;
    if (!this.#contents.isDestroyed() && debug.isAttached()) {
      void this.#send('Overlay.setInspectMode', { mode: 'none', highlightConfig }).catch(noop);
      void this.#send('Overlay.hideHighlight').catch(noop);
      if (this.#attached) {
        this.#attached = false;
        try {
          debug.detach();
        } catch {
          // Already gone with the page.
        }
      }
    }
    this.#reset();
  }

  /**
   * The picked element's details, with its screenshot saved under `checkout` in a folder Git
   * ignores; null while nothing is picked.
   */
  async take(
    checkout: string,
  ): Promise<{ details: ElementDetails; screenshot: string | null } | null> {
    const pick = this.#pick;
    if (!pick) return null;
    const screenshot = pick.png ? await saveShot(checkout, pick.details.tag, pick.png) : null;
    return { details: pick.details, screenshot };
  }

  async #picked(backendNodeId: number): Promise<void> {
    const generation = ++this.#generation;
    try {
      await this.#send('Overlay.setInspectMode', { mode: 'none', highlightConfig });
      const read = await this.#read(backendNodeId);
      if (generation !== this.#generation) return;
      const png = await this.#shoot(read.rect).catch(() => null);
      if (generation !== this.#generation) return;
      await this.#send('Overlay.highlightNode', {
        highlightConfig: selectedConfig,
        backendNodeId,
      }).catch(noop);
      const accessibility = await this.#accessibility(backendNodeId);
      if (generation !== this.#generation) return;
      const details: ElementDetails = { ...read, ...accessibility };
      this.#pick = { details, png };
      this.#set({
        kind: 'picked',
        element: {
          label: elementLabel(details.tag, details.id, details.classes),
          selector: details.selector,
          width: Math.round(details.rect.width),
          height: Math.round(details.rect.height),
          thumbnail: png ? thumbnail(png) : null,
        },
      });
    } catch (error) {
      if (generation !== this.#generation) return;
      console.error('[preview] reading the picked element failed', error);
      // Still inspecting: the developer can pick again.
      await this.#send('Overlay.setInspectMode', { mode: 'searchForNode', highlightConfig }).catch(
        noop,
      );
    }
  }

  async #read(backendNodeId: number): Promise<z.infer<typeof details>> {
    const { frameTree } = (await this.#send('Page.getFrameTree')) as {
      frameTree: { frame: { id: string } };
    };
    const { executionContextId } = (await this.#send('Page.createIsolatedWorld', {
      frameId: frameTree.frame.id,
      worldName: 'disnodo-inspect',
    })) as { executionContextId: number };
    // An element in a child frame is not in the main frame's world; it is read in its own.
    const resolved = (await this.#send('DOM.resolveNode', {
      backendNodeId,
      executionContextId,
    }).catch(() => this.#send('DOM.resolveNode', { backendNodeId }))) as {
      object: { objectId: string };
    };
    try {
      const { result, exceptionDetails } = (await this.#send('Runtime.callFunctionOn', {
        objectId: resolved.object.objectId,
        functionDeclaration: readElement,
        returnByValue: true,
      })) as { result: { value?: unknown }; exceptionDetails?: { text?: string } };
      if (exceptionDetails) throw new Error(exceptionDetails.text ?? 'reading the element failed');
      return details.parse(result.value);
    } finally {
      void this.#send('Runtime.releaseObject', { objectId: resolved.object.objectId }).catch(noop);
    }
  }

  async #accessibility(
    backendNodeId: number,
  ): Promise<{ role: string | null; name: string | null }> {
    try {
      const { nodes } = (await this.#send('Accessibility.getPartialAXTree', {
        backendNodeId,
        fetchRelatives: false,
      })) as { nodes: { role?: { value?: unknown }; name?: { value?: unknown } }[] };
      const node = nodes[0];
      const value = (field: { value?: unknown } | undefined) =>
        typeof field?.value === 'string' && field.value.trim() ? field.value.slice(0, 200) : null;
      const role = value(node?.role);
      return {
        role: role === 'generic' || role === 'none' ? null : role,
        name: value(node?.name),
      };
    } catch {
      return { role: null, name: null };
    }
  }

  /** The element and some of the page around it, without the overlay, at the page's own scale. */
  async #shoot(rect: { x: number; y: number; width: number; height: number }): Promise<Buffer> {
    const metrics = (await this.#send('Page.getLayoutMetrics')) as {
      cssVisualViewport: {
        pageX: number;
        pageY: number;
        clientWidth: number;
        clientHeight: number;
      };
    };
    const view = metrics.cssVisualViewport;
    const left = Math.max(0, rect.x - shotMargin);
    const top = Math.max(0, rect.y - shotMargin);
    const right = Math.min(view.clientWidth, rect.x + rect.width + shotMargin);
    const bottom = Math.min(view.clientHeight, rect.y + rect.height + shotMargin);
    const width = right - left;
    const height = bottom - top;
    if (width < 1 || height < 1) throw new Error('The element is out of view');
    await this.#send('Overlay.hideHighlight').catch(noop);
    // The clip is in the view's pixels: a page scaled down to fit a wide viewport is shot as it
    // shows, since a larger image would only be the same pixels enlarged.
    const zoom = this.#contents.getZoomFactor();
    const { data } = (await this.#send('Page.captureScreenshot', {
      format: 'png',
      clip: {
        x: (view.pageX + left) * zoom,
        y: (view.pageY + top) * zoom,
        width: width * zoom,
        height: height * zoom,
        scale: 1,
      },
    })) as { data: string };
    return Buffer.from(data, 'base64');
  }

  #send(method: string, params?: object): Promise<unknown> {
    return this.#contents.debugger.sendCommand(method, params);
  }

  #reset(): void {
    this.#pick = undefined;
    this.#set({ kind: 'off' });
  }

  #set(state: InspectState): void {
    this.#state = state;
    this.#onChange(state);
  }
}

function thumbnail(png: Buffer): string | null {
  const image = nativeImage.createFromBuffer(png);
  if (image.isEmpty()) return null;
  const { width, height } = image.getSize();
  const scale = Math.min(1, 192 / width, 112 / height);
  return image
    .resize({ width: Math.max(1, Math.round(width * scale)), quality: 'good' })
    .toDataURL();
}

/**
 * Saves a screenshot inside the checkout, where the agent can read it, in a folder that ignores
 * itself so Git never shows it. Only the newest are kept.
 */
async function saveShot(checkout: string, tag: string, png: Buffer): Promise<string> {
  const directory = join(checkout, '.disnodo', 'inspect');
  await mkdir(directory, { recursive: true });
  const [root, resolved] = await Promise.all([realpath(checkout), realpath(directory)]);
  if (!resolved.startsWith(root + sep))
    throw new Error('The screenshot folder leads out of the checkout');
  await writeFile(join(resolved, '.gitignore'), '*\n', { flag: 'w' });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = `${stamp}-${tag.replace(/[^a-z0-9-]/gi, '').slice(0, 20) || 'element'}.png`;
  const file = join(resolved, name);
  await writeFile(file, png);
  const shots = (await readdir(resolved)).filter((each) => each.endsWith('.png')).sort();
  await Promise.all(
    shots
      .slice(0, Math.max(0, shots.length - shotsKept))
      .map((old) => rm(join(resolved, old), { force: true })),
  );
  return file;
}

function noop(): void {
  // Best effort: the page may be gone.
}
