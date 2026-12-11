import { useRef } from 'react';
import type { AgentDelivery, TerminalSessionId, TerminalSessionInfo } from '@shared/terminal';

export interface AgentFeedback {
  readonly recipient: string | undefined;
  readonly send: (text: string, subject?: string) => Promise<boolean>;
}

export function useAgentFeedback(
  sessions: readonly TerminalSessionInfo[],
  activeId: TerminalSessionId | undefined,
  notice: (message: { tone: 'done' | 'failure'; text: string }) => void,
  show: (session: TerminalSessionInfo) => void,
): AgentFeedback {
  const running = sessions.filter(({ agent, status }) => agent && status.kind === 'running');
  const target = running.find(({ id }) => id === activeId) ?? running.at(-1);
  const sending = useRef(false);

  const send = async (text: string, subject = 'the review'): Promise<boolean> => {
    if (sending.current) return false;
    if (!target) {
      notice({
        tone: 'failure',
        text: `No agent is running in this task. Start one, then send ${subject}.`,
      });
      return false;
    }

    sending.current = true;
    let delivery: AgentDelivery;
    try {
      delivery = await window.disnodo.terminal.sendToAgent(target.id, text);
    } catch (error) {
      notice({
        tone: 'failure',
        text: `${subject[0]?.toUpperCase() ?? ''}${subject.slice(1)} could not be sent: ${error instanceof Error ? error.message : String(error)}`,
      });
      return false;
    } finally {
      sending.current = false;
    }

    show(target);
    if (!delivery.sent) {
      notice({
        tone: 'failure',
        text:
          delivery.reason === 'blocked'
            ? `${target.title} is waiting on you (${delivery.need}). Answer it, then send ${subject}.`
            : `${target.title} is no longer running, so ${subject} was not sent. Start an agent, then send it.`,
      });
      return false;
    }
    notice({ tone: 'done', text: `Sent ${subject} to ${target.title}.` });
    return true;
  };

  return { recipient: target?.title, send };
}
