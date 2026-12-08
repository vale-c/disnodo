import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { flowAckBatch, type TerminalExit, type TerminalSessionId } from '@shared/terminal';
import { enableUnicode11 } from '@shared/unicode-widths';
import { webAddress } from '@shared/web-address';
import { platform } from '../platform';
import { currentAppearance, usePalette } from '../theme';
import { peekMark } from '../workspace/usePeek';
import styles from './TerminalView.module.css';

interface TerminalViewProps {
  readonly sessionId: TerminalSessionId;
  /**
   * In its pane, laid over the peek frame, or hidden. A hidden terminal stays mounted, keeping
   * its screen and scroll position.
   */
  readonly place: 'pane' | 'peek' | 'hidden';
  /** At most one terminal holds the keyboard, and with a peek open it is the peeked one. */
  readonly keyboard: boolean;
  /** Takes keyboard focus whenever this changes while it holds the keyboard. */
  readonly focusRequest: number;
  /** The user followed a link in the output. The runtime decides whether it opens. */
  readonly onOpenLink: (address: string) => void;
}

/**
 * A link is followed with the platform's command key held. A plain click stays with the
 * program on screen, which may ask for the mouse, and with selecting text.
 */
const followsLink = (event: MouseEvent) => (platform === 'darwin' ? event.metaKey : event.ctrlKey);
const followGesture = platform === 'darwin' ? '⌘ click' : 'Ctrl+click';
/** How much of an address after its host the note shows. The host is always shown whole. */
const shownAfterHost = 160;

/**
 * The link under the pointer: the address it opens, in three parts so that the host can be
 * told from what surrounds it, and whether the pointer is in the lower half of the terminal.
 */
interface HoveredLink {
  readonly scheme: string;
  readonly host: string;
  readonly rest: string;
  readonly low: boolean;
}

/** The terminal's font: the chosen monospace family, then the usual fallbacks. */
const monoFamily = () =>
  `${getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim()}, "JetBrainsMono Nerd Font", "SF Mono", Menlo, "Cascadia Mono", Consolas, "DejaVu Sans Mono", monospace`;

/** Reads the terminal palette from the active CSS tokens. */
function readTheme(): ITheme {
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue(`--terminal-${name}`).trim();
  return {
    background: token('background'),
    foreground: token('foreground'),
    cursor: token('cursor'),
    cursorAccent: token('background'),
    selectionBackground: token('selection'),
    black: token('black'),
    red: token('red'),
    green: token('green'),
    yellow: token('yellow'),
    blue: token('blue'),
    magenta: token('magenta'),
    cyan: token('cyan'),
    white: token('white'),
    brightBlack: token('bright-black'),
    brightRed: token('bright-red'),
    brightGreen: token('bright-green'),
    brightYellow: token('bright-yellow'),
    brightBlue: token('bright-blue'),
    brightMagenta: token('bright-magenta'),
    brightCyan: token('bright-cyan'),
    brightWhite: token('bright-white'),
  };
}

/**
 * A real terminal bound to a runtime session. Output is written straight into
 * xterm.js and acknowledged once parsed; nothing streams through React state.
 */
export function TerminalView(props: TerminalViewProps) {
  const { sessionId, place, keyboard, focusRequest, onOpenLink } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const [exit, setExit] = useState<TerminalExit | null>(null);
  const [link, setLink] = useState<HoveredLink | null>(null);

  const followLink = useEffectEvent((event: MouseEvent, uri: string) => {
    if (followsLink(event)) onOpenLink(uri);
  });
  const hoverLink = useEffectEvent((event: MouseEvent, uri: string) => {
    // The address as it would open, which is not always the text on screen.
    const address = webAddress(uri);
    const container = containerRef.current;
    if (address === undefined || !container) return;
    const { protocol, host } = new URL(address);
    const scheme = `${protocol}//`;
    const rest = address.slice(scheme.length + host.length);
    const { top, bottom } = container.getBoundingClientRect();
    setLink({
      scheme,
      host,
      rest: rest.length > shownAfterHost ? `${rest.slice(0, shownAfterHost)}…` : rest,
      // The note takes the half the pointer is not in, so it is never under it.
      low: event.clientY > (top + bottom) / 2,
    });
  });
  const { appearance, version: paintVersion } = usePalette();
  const refit = useRef<(() => boolean) | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const api = window.disnodo.terminal;
    const links = {
      activate: (event: MouseEvent, uri: string) => {
        followLink(event, uri);
      },
      hover: (event: MouseEvent, uri: string) => {
        hoverLink(event, uri);
      },
      leave: () => {
        setLink(null);
      },
    };
    const terminal = new Terminal({
      fontFamily: monoFamily(),
      fontSize: currentAppearance().monoSize,
      lineHeight: 1.25,
      cursorBlink: true,
      cursorStyle: 'bar',
      scrollback: 5_000,
      macOptionIsMeta: true,
      theme: readTheme(),
      // Required by the Unicode width API.
      allowProposedApi: true,
      // Links a program marks as such. xterm leaves out every scheme but http and https.
      linkHandler: links,
    });
    enableUnicode11(terminal);
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    // Addresses a program only prints.
    terminal.loadAddon(new WebLinksAddon(links.activate, links));
    terminal.open(container);
    terminalRef.current = terminal;

    let unacknowledged = 0;
    const acknowledge = (chars: number) => {
      unacknowledged += chars;
      if (unacknowledged < flowAckBatch) return;
      api.ack(sessionId, unacknowledged);
      unacknowledged = 0;
    };

    const stopEvents = api.onEvent((event) => {
      if (event.sessionId !== sessionId) return;
      switch (event.kind) {
        case 'reset':
          terminal.reset();
          terminal.write(event.snapshot);
          setExit(null);
          break;
        case 'data':
          terminal.write(event.data, () => {
            acknowledge(event.data.length);
          });
          break;
        case 'exit':
          setExit(event.exit);
          break;
      }
    });

    const subscriptions = [
      terminal.onData((data) => {
        api.input(sessionId, data);
      }),
      terminal.onBinary((data) => {
        api.inputBinary(sessionId, data);
      }),
      terminal.onResize(({ cols, rows }) => {
        api.resize(sessionId, { cols, rows });
      }),
    ];
    terminal.attachCustomKeyEventHandler((event) => clipboardShortcut(terminal, event));

    const fitToContainer = () => {
      if (container.clientWidth === 0 || container.clientHeight === 0) return false;
      fit.fit();
      return true;
    };
    refit.current = fitToContainer;
    let frame = 0;
    const resizeObserver = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fitToContainer);
    });
    resizeObserver.observe(container);
    // Fit before attaching so the snapshot is replayed at the size it will be shown at.
    if (fitToContainer()) api.resize(sessionId, { cols: terminal.cols, rows: terminal.rows });
    void api.attach(sessionId);

    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      stopEvents();
      for (const subscription of subscriptions) subscription.dispose();
      void api.detach(sessionId);
      terminalRef.current = null;
      terminal.dispose();
    };
  }, [sessionId]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    terminal.options.theme = readTheme();
    terminal.options.fontFamily = monoFamily();
    terminal.options.fontSize = appearance.monoSize;
    // A new font or size changes the cell, so the same box holds other columns and rows.
    refit.current?.();
  }, [paintVersion, appearance.monoSize]);

  // With a peek open two terminals are on screen, and only the one with the keyboard shows a
  // caret. Alone on screen, a terminal that lost the keyboard keeps its outline. This runs
  // before the blur below, which is what draws the caret's row again.
  const shown = place !== 'hidden';
  useLayoutEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    terminal.options.cursorInactiveStyle = shown && !keyboard ? 'none' : 'outline';
    // xterm reads the style only when it draws the caret's row.
    const row = terminal.buffer.active.cursorY;
    terminal.refresh(row, row);
  }, [shown, keyboard]);

  // Chromium takes focus from a hidden element only at the next frame. Keys that
  // arrive before then would reach this session while another workspace is shown.
  // The terminal a peek takes the keyboard from stays on screen, and gives it up as early.
  useLayoutEffect(() => {
    if (!keyboard) terminalRef.current?.blur();
  }, [keyboard]);

  const takeKeyboard = useEffectEvent(() => {
    if (!keyboard) return;
    terminalRef.current?.focus();
    // A request is at the end of the output, wherever this terminal was last scrolled to.
    if (place === 'peek') terminalRef.current?.scrollToBottom();
  });
  // Only on arriving or on request. A terminal that is on screen when a peek closes does not
  // take the keyboard back by itself: closing puts it where it was, which may be elsewhere.
  useEffect(() => {
    if (shown) takeKeyboard();
  }, [shown, focusRequest]);

  return (
    <div
      className={styles.root}
      hidden={!shown}
      {...(place === 'peek' && { [peekMark]: 'terminal' })}
    >
      <div className={styles.screen}>
        <div ref={containerRef} className={styles.viewport} data-testid="terminal" />
        {link && (
          <p className={styles.link} data-low={link.low || undefined} data-testid="link-note">
            {followGesture} to open {link.scheme}
            <strong>{link.host}</strong>
            {link.rest}
          </p>
        )}
      </div>
      {exit && (
        <p className={styles.exit} role="status">
          {describeExit(exit)}
        </p>
      )}
    </div>
  );
}

function describeExit(exit: TerminalExit): string {
  if (exit.signal !== null) return `Process ended by signal ${exit.signal}`;
  return exit.exitCode === 0 ? 'Process exited' : `Process exited with code ${exit.exitCode}`;
}

/** Ctrl+Shift+C / Ctrl+Shift+V copy and paste on Linux and Windows. */
function clipboardShortcut(terminal: Terminal, event: KeyboardEvent): boolean {
  if (window.disnodo.platform === 'darwin') return true;
  if (event.type !== 'keydown' || !event.ctrlKey || !event.shiftKey || event.altKey) return true;
  const key = event.key.toLowerCase();
  if (key === 'c' && terminal.hasSelection()) {
    void navigator.clipboard.writeText(terminal.getSelection());
    return false;
  }
  // Chromium already pastes on Ctrl+Shift+V; keep xterm from also sending ^V.
  if (key === 'v') return false;
  return true;
}
