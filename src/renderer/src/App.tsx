import { useEffect, useEffectEvent, useMemo, useState } from 'react';
import { Group, Panel, Separator, useDefaultLayout, usePanelRef } from 'react-resizable-panels';
import type { PanelImperativeHandle } from 'react-resizable-panels';
import type { WorkspaceSummary } from '@shared/ipc';
import { commandForKey, type CommandId } from '@shared/keymap';
import type { TerminalSessionId } from '@shared/terminal';
import styles from './App.module.css';
import { platform, shortcutLabel } from './platform';
import { PreviewPane } from './preview/PreviewPane';
import { usePreviewState } from './preview/usePreviewState';
import { CommandPalette, type PaletteCommand } from './shell/CommandPalette';
import { Sidebar } from './shell/Sidebar';
import { TerminalPane } from './shell/TerminalPane';
import { useTerminalSessions } from './terminal/useTerminalSessions';

/** sessionStorage survives reloads, so a reload never starts another shell. */
const startedKey = 'disnodo:started-initial-terminal';
const activeKey = 'disnodo:active-terminal';
const initialSize = { cols: 80, rows: 24 };

const commandTitles: Record<Exclude<CommandId, 'palette.toggle'>, string> = {
  'terminal.new': 'New terminal',
  'terminal.close': 'Close terminal',
  'terminal.next': 'Next terminal',
  'terminal.previous': 'Previous terminal',
  'terminal.focus': 'Focus terminal',
  'sidebar.toggle': 'Toggle sidebar',
  'preview.toggle': 'Toggle preview',
  'preview.reload': 'Reload preview',
  'preview.devtools': 'Preview developer tools',
};

/** Panes manage their own scrolling; a scrollbar on a panel would steal space from the terminal. */
const panelStyle = { overflow: 'hidden' } as const;

type PaletteCommandId = keyof typeof commandTitles;

/** Commands that would do something right now; the rest stay out of the palette. */
function availableCommands(hasTerminals: boolean, hasPreview: boolean): PaletteCommandId[] {
  return (Object.keys(commandTitles) as PaletteCommandId[]).filter((command) => {
    if (command === 'terminal.new') return true;
    if (command.startsWith('terminal.')) return hasTerminals;
    if (command === 'preview.reload' || command === 'preview.devtools') return hasPreview;
    return true;
  });
}

function toggle(panel: PanelImperativeHandle | null): void {
  if (!panel) return;
  if (panel.isCollapsed()) panel.expand();
  else panel.collapse();
}

export function App() {
  const api = window.disnodo;
  const sessions = useTerminalSessions();
  const preview = usePreviewState();
  const [workspace, setWorkspace] = useState<WorkspaceSummary>();
  const [selectedId, setSelectedId] = useState(() => sessionStorage.getItem(activeKey));
  const [focusRequest, setFocusRequest] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [previewCollapsed, setPreviewCollapsed] = useState(false);
  const sidebarRef = usePanelRef();
  const previewRef = usePanelRef();
  const layout = useDefaultLayout({ id: 'disnodo:layout', storage: localStorage });

  const list = useMemo(() => sessions ?? [], [sessions]);
  const activeId = (list.find((session) => session.id === selectedId) ?? list[0])?.id;
  const previewAvailable = Boolean(preview?.target);

  useEffect(() => {
    void api.workspace().then(setWorkspace);
  }, [api]);

  useEffect(() => {
    if (!sessions || sessions.length > 0 || sessionStorage.getItem(startedKey)) return;
    sessionStorage.setItem(startedKey, '1');
    void api.terminal.create({ size: initialSize });
  }, [api, sessions]);

  const focusTerminal = () => {
    setFocusRequest((request) => request + 1);
  };

  const select = (id: TerminalSessionId | undefined) => {
    if (id) sessionStorage.setItem(activeKey, id);
    else sessionStorage.removeItem(activeKey);
    setSelectedId(id ?? null);
    focusTerminal();
  };

  const newTerminal = async () => {
    const info = await api.terminal.create({ size: initialSize });
    select(info.id);
  };

  const closeTerminal = async (id: TerminalSessionId) => {
    const index = list.findIndex((session) => session.id === id);
    if (!(await api.terminal.close(id))) {
      focusTerminal();
      return;
    }
    if (id === activeId) select((list[index + 1] ?? list[index - 1])?.id);
  };

  const cycle = (step: 1 | -1) => {
    const index = list.findIndex((session) => session.id === activeId);
    if (index === -1) return;
    select(list[(index + step + list.length) % list.length]?.id);
  };

  const run = (command: CommandId) => {
    if (command !== 'palette.toggle') setPaletteOpen(false);
    switch (command) {
      case 'palette.toggle':
        setPaletteOpen((open) => !open);
        break;
      case 'terminal.new':
        void newTerminal();
        break;
      case 'terminal.close':
        if (activeId) void closeTerminal(activeId);
        break;
      case 'terminal.next':
        cycle(1);
        break;
      case 'terminal.previous':
        cycle(-1);
        break;
      case 'terminal.focus':
        focusTerminal();
        break;
      case 'sidebar.toggle':
        toggle(sidebarRef.current);
        focusTerminal();
        break;
      case 'preview.toggle':
        toggle(previewRef.current);
        break;
      case 'preview.reload':
        void api.preview.reload();
        break;
      case 'preview.devtools':
        void api.preview.toggleDevTools();
        break;
    }
  };

  const onCommand = useEffectEvent(run);

  useEffect(() => {
    // Capture phase: application chords win over the focused terminal.
    const onKeyDown = (event: KeyboardEvent) => {
      const command = commandForKey(
        {
          code: event.code,
          ctrl: event.ctrlKey,
          meta: event.metaKey,
          shift: event.shiftKey,
          alt: event.altKey,
        },
        platform,
      );
      if (!command) return;
      event.preventDefault();
      event.stopPropagation();
      onCommand(command);
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    const stopNativeCommands = api.onCommand((command) => {
      onCommand(command);
    });
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      stopNativeCommands();
    };
  }, [api]);

  const paletteCommands: PaletteCommand[] = [
    ...availableCommands(list.length > 0, previewAvailable).map((command) => ({
      id: command,
      title: commandTitles[command],
      shortcut: shortcutLabel(command),
      run: () => {
        run(command);
      },
    })),
    ...list.map((session) => ({
      id: `terminal:${session.id}`,
      title: `Terminal: ${session.title}`,
      run: () => {
        select(session.id);
      },
    })),
    { id: 'app.devtools', title: 'Developer tools', run: () => void api.toggleDevTools() },
  ];

  return (
    <div className={styles.app}>
      <Group
        id="main"
        className={styles.group}
        defaultLayout={layout.defaultLayout}
        onLayoutChanged={layout.onLayoutChanged}
      >
        <Panel
          id="sidebar-panel"
          style={panelStyle}
          panelRef={sidebarRef}
          defaultSize={232}
          minSize={180}
          maxSize={360}
          collapsible
          groupResizeBehavior="preserve-pixel-size"
          onResize={(size) => {
            setSidebarCollapsed(size.inPixels === 0);
          }}
        >
          <Sidebar
            workspace={workspace}
            sessions={list}
            activeId={activeId}
            onSelect={select}
            onClose={(id) => void closeTerminal(id)}
            onNewTerminal={() => void newTerminal()}
            onOpenPalette={() => {
              setPaletteOpen(true);
            }}
          />
        </Panel>
        <Separator className={styles.separator} />
        <Panel id="terminal-panel" style={panelStyle} minSize={280}>
          <TerminalPane
            sessions={list}
            activeId={activeId}
            focusRequest={focusRequest}
            sidebarCollapsed={sidebarCollapsed}
            previewCollapsed={previewCollapsed}
            onNewTerminal={() => void newTerminal()}
            onShowSidebar={() => sidebarRef.current?.expand()}
            onShowPreview={() => previewRef.current?.expand()}
          />
        </Panel>
        <Separator className={styles.separator} />
        <Panel
          id="preview-panel"
          style={panelStyle}
          panelRef={previewRef}
          defaultSize="42%"
          minSize={240}
          collapsible
          onResize={(size) => {
            setPreviewCollapsed(size.inPixels === 0);
          }}
        >
          <PreviewPane
            state={preview}
            obscured={paletteOpen}
            onCollapse={() => previewRef.current?.collapse()}
          />
        </Panel>
      </Group>
      <CommandPalette
        open={paletteOpen}
        commands={paletteCommands}
        onClose={() => {
          setPaletteOpen(false);
        }}
      />
    </div>
  );
}
