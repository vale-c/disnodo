import { Dialog } from '@base-ui/react/dialog';
import { Tabs } from '@base-ui/react/tabs';
import { Bell, Bot, Info, Palette, X } from 'lucide-react';
import { useRef } from 'react';
import type { SettingsChange } from '@shared/ipc';
import type { Settings } from '@shared/settings';
import type { AgentId, AgentInfo } from '@shared/agents';
import { IconButton } from '../ui/IconButton';
import { AgentList } from './AgentList';
import { AboutRows } from './AppUpdates';
import type { WorkspaceId } from '@shared/workspace';
import { ThemePicker } from './ThemePicker';
import { InterfaceSettings } from './InterfaceSettings';
import { NotificationRows } from './NotificationRows';
import { Row, Segmented } from './controls';
import styles from './SettingsDialog.module.css';

interface SettingsDialogProps {
  /** An agent opens its part of Agents. */
  readonly open: boolean | AgentId;
  readonly workspaceId: WorkspaceId | null;
  readonly onClose: (prompt?: string) => void;
  readonly settings: Settings;
  readonly onChange: (change: SettingsChange) => Promise<string | undefined>;
  readonly agents: readonly AgentInfo[];
  /** Absent while no workspace can hold a terminal. */
  readonly onInstall?: ((agent: AgentId) => void) | undefined;
  readonly onAgentsChanged: () => void;
}

const sections = [
  { title: 'Appearance', Icon: Palette },
  { title: 'Agents', Icon: Bot },
  { title: 'Notifications', Icon: Bell },
  { title: 'About', Icon: Info },
];

const themeNames = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const;

export function SettingsDialog(props: SettingsDialogProps) {
  const { settings, agents } = props;
  const askingAgent = useRef(false);
  const shownAgent = typeof props.open === 'string' ? props.open : undefined;
  const defaultAgent = settings.agent ?? agents[0]?.id ?? null;
  return (
    <Dialog.Root
      open={props.open !== false}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup
          className={styles.popup}
          finalFocus={() => {
            const restore = !askingAgent.current;
            askingAgent.current = false;
            return restore;
          }}
        >
          <header className={styles.header}>
            <Dialog.Title className={styles.title}>Settings</Dialog.Title>
            <Dialog.Close
              render={
                <IconButton label="Close settings">
                  <X />
                </IconButton>
              }
            />
          </header>
          <Tabs.Root
            defaultValue={shownAgent ? 'Agents' : 'Appearance'}
            orientation="vertical"
            className={styles.layout}
          >
            <Tabs.List className={styles.navigation} aria-label="Settings sections" activateOnFocus>
              {sections.map(({ title, Icon }) => (
                <Tabs.Tab key={title} value={title} className={styles.navItem}>
                  <Icon aria-hidden />
                  {title}
                </Tabs.Tab>
              ))}
            </Tabs.List>
            <Tabs.Panel value="Appearance" className={styles.page}>
              <h2 className={styles.pageTitle}>Appearance</h2>
              <Tabs.Root defaultValue="Themes">
                <Tabs.List
                  className={styles.subnav}
                  aria-label="Appearance sections"
                  activateOnFocus
                >
                  <Tabs.Tab value="Themes">Themes</Tabs.Tab>
                  <Tabs.Tab value="Interface">Interface</Tabs.Tab>
                </Tabs.List>
                <Tabs.Panel value="Themes">
                  <ThemePicker
                    workspaceId={props.workspaceId}
                    appearance={settings.appearance}
                    onChange={props.onChange}
                    onAskAgent={
                      agents.length
                        ? (prompt) => {
                            askingAgent.current = true;
                            props.onClose(prompt);
                          }
                        : undefined
                    }
                  >
                    <Row label="Colour mode">
                      <Segmented
                        label="Colour mode"
                        options={themeNames}
                        value={settings.theme}
                        onChange={(theme) => void props.onChange({ theme })}
                      />
                    </Row>
                  </ThemePicker>
                </Tabs.Panel>
                <Tabs.Panel value="Interface">
                  <InterfaceSettings
                    appearance={settings.appearance}
                    onChange={(appearance) => void props.onChange({ appearance })}
                  />
                </Tabs.Panel>
              </Tabs.Root>
            </Tabs.Panel>
            <Tabs.Panel value="Agents" className={styles.page}>
              <h2 className={styles.pageTitle}>Agents</h2>
              <AgentList
                agents={agents}
                defaultAgent={defaultAgent}
                shownAgent={shownAgent}
                launch={settings.agentLaunch}
                saved={settings.agentArgs}
                onDefault={(agent) => void props.onChange({ agent })}
                onLaunch={(agentLaunch) => void props.onChange({ agentLaunch })}
                onSave={(id, text) => props.onChange({ agentArgs: { id, text } })}
                onInstall={props.onInstall}
                onAgentsChanged={props.onAgentsChanged}
              />
            </Tabs.Panel>
            <Tabs.Panel value="Notifications" className={styles.page}>
              <h2 className={styles.pageTitle}>Notifications</h2>
              <NotificationRows settings={settings.notify} onChange={props.onChange} />
            </Tabs.Panel>
            <Tabs.Panel value="About" className={styles.page}>
              <h2 className={styles.pageTitle}>About</h2>
              <AboutRows />
            </Tabs.Panel>
          </Tabs.Root>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
