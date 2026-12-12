import { terminalPasteShortcut, type AttachmentPaste } from '@shared/attachments';
import type { CommandResult } from '@shared/ipc';
import type { Terminal } from '@xterm/xterm';
import type { TerminalSessionId } from '@shared/terminal';

export function terminalAttachments(
  container: HTMLElement,
  terminal: Terminal,
  sessionId: TerminalSessionId,
  hasAgent: boolean,
  report: (message: string | undefined) => void,
) {
  const api = window.disnodo.attachments;
  const target = { kind: 'terminal', sessionId } as const;
  let focus: object | undefined;
  let busy = false;

  const gainedFocus = () => {
    if (!focus && container.contains(document.activeElement)) {
      focus = {};
      api.focus(sessionId);
    }
  };
  const lostFocus = () => {
    if (!focus) return;
    focus = undefined;
    api.focus(null);
  };

  const insert = async (read: () => Promise<CommandResult<AttachmentPaste>>) => {
    if (!focus || busy) return;
    const expected = focus;
    busy = true;
    try {
      report(undefined);
      const result = await read();
      if (result.ok) {
        if (result.value.kind === 'text') {
          if (focus === expected && result.value.text) terminal.paste(result.value.text);
          return;
        }
        const ids = result.value.items.map(({ id }) => id);
        try {
          if (focus !== expected) return;
          const pasted = await api.paste(sessionId, ids);
          if (!pasted.ok && focus === expected) report(pasted.error);
        } finally {
          await api.discard(target, ids);
        }
      } else if (focus === expected) report(result.error);
    } catch (error) {
      if (focus === expected) report(error instanceof Error ? error.message : String(error));
    } finally {
      busy = false;
    }
  };

  const transfer = () =>
    insert(async () => {
      const result = await window.disnodo.attachTransfer(target);
      return result.ok ? { ok: true, value: { kind: 'files', items: result.value } } : result;
    });

  const paste = (event: ClipboardEvent) => {
    if (!hasAgent || !event.isTrusted || !event.clipboardData?.files.length) return;
    event.preventDefault();
    event.stopPropagation();
    void transfer();
  };
  const dragOver = (event: DragEvent) => {
    if (hasAgent && event.dataTransfer?.types.includes('Files')) event.preventDefault();
  };
  const drop = (event: DragEvent) => {
    if (!hasAgent || !event.isTrusted || !event.dataTransfer?.files.length) return;
    event.preventDefault();
    terminal.focus();
    void transfer();
  };
  const handlers = new AbortController();
  const options = { capture: true, signal: handlers.signal };
  container.addEventListener('focus', gainedFocus, options);
  container.addEventListener('blur', lostFocus, options);
  container.addEventListener('paste', paste, options);
  container.addEventListener('dragover', dragOver, options);
  container.addEventListener('drop', drop, options);
  window.addEventListener('focus', gainedFocus, { signal: handlers.signal });
  window.addEventListener('blur', lostFocus, { signal: handlers.signal });

  return {
    key(event: KeyboardEvent): boolean {
      if (event.type !== 'keydown') return true;
      if (event.key === 'Enter' && busy) {
        event.preventDefault();
        report('Wait for the attachments to finish pasting, then press Enter.');
        return false;
      }
      report(undefined);
      if (window.disnodo.platform !== 'darwin' && terminalPasteShortcut(event)) {
        if (hasAgent) {
          // Chromium's Ctrl+Shift+V strips files. Read the clipboard for this terminal.
          event.preventDefault();
          void insert(() => window.disnodo.attachClipboard(sessionId));
        }
        return false;
      }
      return true;
    },
    dispose() {
      lostFocus();
      handlers.abort();
    },
  };
}
