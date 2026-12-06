import { FitAddon } from '@xterm/addon-fit';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef, useState } from 'react';
import { flowAckBatch, type TerminalExit, type TerminalSessionId } from '@shared/terminal';
import { useColorScheme } from '../theme';
import styles from './TerminalView.module.css';

interface TerminalViewProps {
  readonly sessionId: TerminalSessionId;
  /** Takes keyboard focus whenever this becomes true. */
  readonly focused: boolean;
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
export function TerminalView({ sessionId, focused }: TerminalViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const [exit, setExit] = useState<TerminalExit | null>(null);
  const colorScheme = useColorScheme();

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
    });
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

    const input = (data: string) => {
      api.input(sessionId, data);
    };
    const inputSubscriptions = [terminal.onData(input), terminal.onBinary(input)];
    terminal.attachCustomKeyEventHandler((event) => clipboardShortcut(terminal, event));

    let frame = 0;
    const fitToContainer = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (container.clientWidth === 0 || container.clientHeight === 0) return;
        fit.fit();
        api.resize(sessionId, { cols: terminal.cols, rows: terminal.rows });
      });
    };
    const resizeObserver = new ResizeObserver(fitToContainer);
    resizeObserver.observe(container);
    fitToContainer();
    void api.attach(sessionId);

    return () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      stopEvents();
      for (const subscription of inputSubscriptions) subscription.dispose();
      void api.detach(sessionId);
      terminalRef.current = null;
      terminal.dispose();
    };
  }, [sessionId]);

  useEffect(() => {
    if (terminalRef.current) terminalRef.current.options.theme = readTheme();
  }, [colorScheme]);

  useEffect(() => {
    if (focused) terminalRef.current?.focus();
  }, [focused]);

  return (
    <div className={styles.root}>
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
