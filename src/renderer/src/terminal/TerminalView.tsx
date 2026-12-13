import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { agentName, type AgentId } from '@shared/agents';
import { flowAckBatch, type TerminalExit, type TerminalSessionId } from '@shared/terminal';
import { enableUnicode11 } from '@shared/unicode-widths';
import { webAddress } from '@shared/web-address';
import { platform } from '../platform';
import { Button } from '../ui/Button';
import { currentAppearance, usePalette } from '../theme';
import { terminalAttachments } from './terminal-attachments';
import styles from './TerminalView.module.css';

interface TerminalViewProps {
  readonly sessionId: TerminalSessionId;
  readonly shown: boolean;
  readonly focusRequest: number;
  readonly onOpenLink: (address: string) => void;
  readonly agent?: AgentId | undefined;
  /** Starts the agent again on its own conversation once it has ended. */
  readonly onReopen?: (() => void) | undefined;
}

// A plain click belongs to the program, which may take the mouse, and to selecting text.
const followsLink = (event: MouseEvent) => (platform === 'darwin' ? event.metaKey : event.ctrlKey);
const followGesture = platform === 'darwin' ? '⌘ click' : 'Ctrl+click';
const shownAfterHost = 160;

interface HoveredLink {
  readonly scheme: string;
  readonly host: string;
  readonly rest: string;
  readonly low: boolean;
}

const monoFamily = () =>
  getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim();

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

/** Output goes straight into xterm and is acknowledged once parsed, never through React state. */
export function TerminalView(props: TerminalViewProps) {
  const { sessionId, shown, focusRequest, onOpenLink, agent, onReopen } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const [exit, setExit] = useState<TerminalExit | null>(null);
  const [attachmentNote, setAttachmentNote] = useState<string>();
  const [link, setLink] = useState<HoveredLink | null>(null);

  const followLink = useEffectEvent((event: MouseEvent, uri: string) => {
    if (followsLink(event)) onOpenLink(uri);
  });
  const hoverLink = useEffectEvent((event: MouseEvent, uri: string) => {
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
      low: event.clientY > (top + bottom) / 2,
    });
  });
  const { palette, appearance, version: paintVersion } = usePalette();
  const minimumContrast = palette.terminal ? 4.5 : 1;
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
      allowProposedApi: true,
      // xterm opens only http and https links of its own accord.
      linkHandler: links,
    });
    enableUnicode11(terminal);
    const fit = new FitAddon();
    terminal.loadAddon(fit);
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
    const attachments = terminalAttachments(
      container,
      terminal,
      sessionId,
      agent !== undefined,
      setAttachmentNote,
    );
    terminal.attachCustomKeyEventHandler(
      (event) => attachments.key(event) && clipboardShortcut(terminal, event),
    );
    // App reads data-selection so Ctrl+Shift+C copies before it inspects the preview.
    subscriptions.push(
      terminal.onSelectionChange(() => {
        container.toggleAttribute('data-selection', terminal.hasSelection());
      }),
    );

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
      attachments.dispose();
      terminalRef.current = null;
      terminal.dispose();
    };
  }, [sessionId, agent]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;
    terminal.options.theme = readTheme();
    terminal.options.minimumContrastRatio = minimumContrast;
    const family = monoFamily();
    if (
      terminal.options.fontFamily !== family ||
      terminal.options.fontSize !== appearance.monoSize
    ) {
      terminal.options.fontFamily = family;
      terminal.options.fontSize = appearance.monoSize;
      refit.current?.();
    }
  }, [paintVersion, appearance.monoSize, minimumContrast, sessionId]);

  // Chromium drops focus from a hidden element only next frame; keys before then would reach this session.
  useLayoutEffect(() => {
    if (!shown) terminalRef.current?.blur();
  }, [shown]);

  useEffect(() => {
    if (shown) terminalRef.current?.focus();
  }, [shown, focusRequest]);

  return (
    <div className={styles.root} hidden={!shown}>
      <div className={styles.screen}>
        <div ref={containerRef} className={styles.viewport} data-testid="terminal" />
        {attachmentNote && (
          <p className={styles.link} role="status">
            {attachmentNote}
          </p>
        )}
        {link && !attachmentNote && (
          <p className={styles.link} data-low={link.low || undefined} data-testid="link-note">
            {followGesture} to open {link.scheme}
            <strong>{link.host}</strong>
            {link.rest}
          </p>
        )}
      </div>
      {exit && (
        <div className={styles.exit}>
          <p role="status">{describeExit(exit)}</p>
          {onReopen && agent && (
            <Button variant="quiet" onClick={onReopen}>
              Reopen {agentName(agent)}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function describeExit(exit: TerminalExit): string {
  if (exit.signal !== null) return `Process ended by signal ${exit.signal}`;
  return exit.exitCode === 0 ? 'Process exited' : `Process exited with code ${exit.exitCode}`;
}

function clipboardShortcut(terminal: Terminal, event: KeyboardEvent): boolean {
  if (window.disnodo.platform === 'darwin') return true;
  if (event.type !== 'keydown' || !event.ctrlKey || !event.shiftKey || event.altKey) return true;
  const key = event.key.toLowerCase();
  if (key === 'c' && terminal.hasSelection()) {
    void navigator.clipboard.writeText(terminal.getSelection());
    return false;
  }
  return true;
}
