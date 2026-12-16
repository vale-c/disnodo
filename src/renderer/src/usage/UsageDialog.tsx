import { Dialog } from '@base-ui/react/dialog';
import { RefreshCw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { agentIds, agentName, type AgentId } from '@shared/agents';
import type { UsageReading } from '@shared/usage';
import { useLive } from '../live';
import { IconButton } from '../ui/IconButton';
import { ProviderUsage } from './ProviderUsage';
import { ExternalLink } from './ExternalLink';
import { fullDate, timeOfDay } from './format';
import styles from './UsageDialog.module.css';

const providerOrder: readonly AgentId[] = ['codex', 'claude', 'grok', 'antigravity'];

interface UsageHandoff {
  readonly agent: AgentId;
  readonly run: () => void;
}

export function UsageDialog({
  open,
  onOpenChange,
  handoff,
}: {
  readonly handoff: UsageHandoff | undefined;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  // Kept here, outside the popup, so it opens on the last readings.
  const readings = useLive(
    () => window.disnodo.usage.state(),
    (changed) => window.disnodo.usage.onChanged(changed),
  );
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        {open && (
          <>
            <Dialog.Backdrop className={styles.backdrop} />
            <UsagePopup
              readings={readings ?? agentIds.map((agent) => ({ agent, checking: true }))}
              handoff={
                handoff && {
                  agent: handoff.agent,
                  run: () => {
                    onOpenChange(false);
                    handoff.run();
                  },
                }
              }
            />
          </>
        )}
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const isMissing = ({ usage }: UsageReading) =>
  usage?.quota.kind === 'unavailable' && usage.quota.reason === 'missing-cli';

function UsagePopup({
  readings,
  handoff,
}: {
  readonly readings: readonly UsageReading[];
  readonly handoff: UsageHandoff | undefined;
}) {
  const [tick, setTick] = useState(Date.now);
  useEffect(() => {
    void window.disnodo.usage.refresh('stale');
    const timer = window.setInterval(() => {
      setTick(Date.now());
    }, 30_000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);

  const ordered = providerOrder.flatMap((id) => readings.find(({ agent }) => agent === id) ?? []);
  const missing = ordered.filter(isMissing);
  const shown = ordered.filter((reading) => !isMissing(reading));
  const checking = shown.some((reading) => reading.checking);
  const lastCheck = Math.max(0, ...shown.map(({ usage }) => usage?.checkedAt ?? 0));
  const now = Math.max(tick, lastCheck);

  return (
    <Dialog.Popup className={styles.popup}>
      <header className={styles.header}>
        <Dialog.Title className={styles.title}>Usage</Dialog.Title>
        <span
          className={styles.status}
          role="status"
          title={lastCheck ? fullDate.format(lastCheck) : undefined}
        >
          {checking || (shown.length > 0 && !lastCheck)
            ? 'Checking…'
            : lastCheck > 0 && `Checked ${timeOfDay.format(lastCheck)}`}
        </span>
        <IconButton
          label="Refresh usage"
          aria-disabled={checking}
          className={styles.refresh}
          onClick={() => {
            void window.disnodo.usage.refresh('all');
          }}
        >
          <RefreshCw />
        </IconButton>
        <Dialog.Close
          render={
            <IconButton label="Close usage">
              <X />
            </IconButton>
          }
        />
      </header>
      <div className={styles.body}>
        <Dialog.Description className={styles.description}>
          Plan limits for the default CLI accounts on this computer.
        </Dialog.Description>
        {shown.map((reading) => (
          <ProviderUsage
            key={reading.agent}
            reading={reading}
            now={now}
            onHandoff={handoff?.agent === reading.agent ? handoff.run : undefined}
          />
        ))}
        {missing.length > 0 && (
          <p className={styles.missing}>
            Not installed: {missing.map(({ agent }) => agentName(agent)).join(', ')}
          </p>
        )}
      </div>
      <footer className={styles.footer}>
        <span>API billing</span>
        <ExternalLink url="https://platform.openai.com/usage">OpenAI</ExternalLink>
        <ExternalLink url="https://platform.claude.com/cost">Anthropic</ExternalLink>
        <ExternalLink url="https://aistudio.google.com/usage">Google</ExternalLink>
        <ExternalLink url="https://console.x.ai/">xAI</ExternalLink>
      </footer>
    </Dialog.Popup>
  );
}
