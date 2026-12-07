import { FitAddon } from '@xterm/addon-fit';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flowAckBatch, type TerminalExit, type TerminalSessionId } from '@shared/terminal';
import { enableUnicode11 } from '@shared/unicode-widths';
import { useColorScheme, useLook } from '../theme';
import styles from './TerminalView.module.css';

interface TerminalViewProps {
  readonly sessionId: TerminalSessionId;
  /** Hidden terminals stay mounted, keeping their screen and scroll position. */
  readonly visible: boolean;
  /** Takes keyboard focus whenever this changes while visible. */
  readonly focusRequest: number;
}

const fontFamily =
  '"JetBrains Mono", "JetBrainsMono Nerd Font", "SF Mono", Menlo, "Cascadia Mono", Consolas, "DejaVu Sans Mono", monospace';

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
export function TerminalView({ sessionId, visible, focusRequest }: TerminalViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const [exit, setExit] = useState<TerminalExit | null>(null);
  const colorScheme = useColorScheme();
  const look = useLook();

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const api = window.disnodo.terminal;
    const terminal = new Terminal({
      fontFamily,
      fontSize: 13,
      lineHeight: 1.25,
      cursorBlink: true,
      cursorStyle: 'bar',
      scrollback: 5_000,
      macOptionIsMeta: true,
      theme: readTheme(),
      // Required by the Unicode width API.
      allowProposedApi: true,
    });
    enableUnicode11(terminal);
    const fit = new FitAddon();
    terminal.loadAddon(fit);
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
    if (terminalRef.current) terminalRef.current.options.theme = readTheme();
  }, [colorScheme, look]);

  // Chromium takes focus from a hidden element only at the next frame. Keys that
  // arrive before then would reach this session while another workspace is shown.
  useLayoutEffect(() => {
    if (!visible) terminalRef.current?.blur();
  }, [visible]);

  useEffect(() => {
    if (visible) terminalRef.current?.focus();
  }, [visible, focusRequest]);

  return (
    <div className={styles.root} hidden={!visible}>
      <div ref={containerRef} className={styles.viewport} data-testid="terminal" />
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
