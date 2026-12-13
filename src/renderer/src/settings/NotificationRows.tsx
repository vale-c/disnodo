import type { SettingsChange } from '@shared/ipc';
import type { NotifySettings } from '@shared/settings';
import { CompletionSoundRow } from './CompletionSoundRow';
import { Row, Segmented } from './controls';
import styles from './SettingsDialog.module.css';

export function NotificationRows({
  settings,
  onChange,
}: {
  settings: NotifySettings;
  onChange: (change: SettingsChange) => Promise<string | undefined>;
}) {
  return (
    <>
      <h3 className={styles.groupTitle}>Desktop alerts</h3>
      <Row label="When an agent waits" hint="Only while Disnodo is in the background.">
        <OnOff
          label="Notify when an agent waits"
          value={settings.waits}
          onChange={(waits) => void onChange({ notify: { waits } })}
        />
      </Row>
      <Row label="When an agent finishes" hint="A finished turn, an error or an exit.">
        <OnOff
          label="Notify when an agent finishes"
          value={settings.finishes}
          onChange={(finishes) => void onChange({ notify: { finishes } })}
        />
      </Row>
      <h3 className={styles.groupTitle}>Sound</h3>
      <CompletionSoundRow settings={settings} onChange={onChange} />
    </>
  );
}

function OnOff(props: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <Segmented
      label={props.label}
      options={[
        { value: 'on', label: 'On' },
        { value: 'off', label: 'Off' },
      ]}
      value={props.value ? 'on' : 'off'}
      onChange={(value) => {
        props.onChange(value === 'on');
      }}
    />
  );
}
