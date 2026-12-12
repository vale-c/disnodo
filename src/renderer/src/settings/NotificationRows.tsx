import { Play } from 'lucide-react';
import { useState } from 'react';
import type { CompletionSound, NotifySettings } from '@shared/settings';
import { IconButton } from '../ui/IconButton';
import { Select } from '../ui/Select';
import { playCompletionSound, soundOptions } from './completion-sound';
import { Row, Segmented } from './controls';
import styles from './SettingsDialog.module.css';

export function NotificationRows({
  settings,
  onChange,
}: {
  settings: NotifySettings;
  onChange: (change: Partial<NotifySettings>) => Promise<string | undefined>;
}) {
  return (
    <>
      <CompletionSoundRow
        value={settings.completionSound}
        onChange={(completionSound) => onChange({ completionSound })}
      />
      <Row label="When an agent waits" hint="Only while Disnodo is in the background.">
        <OnOff
          label="Notify when an agent waits"
          value={settings.waits}
          onChange={(waits) => void onChange({ waits })}
        />
      </Row>
      <Row label="When an agent finishes" hint="A finished turn, an error or an exit.">
        <OnOff
          label="Notify when an agent finishes"
          value={settings.finishes}
          onChange={(finishes) => void onChange({ finishes })}
        />
      </Row>
    </>
  );
}

function CompletionSoundRow(props: {
  value: CompletionSound;
  onChange: (value: CompletionSound) => Promise<string | undefined>;
}) {
  const [error, setError] = useState<string>();
  return (
    <Row
      label="Completion sound"
      hint={
        error ? (
          <span role="status">{error}</span>
        ) : (
          'Plays when an agent finishes away from the terminal you’re viewing.'
        )
      }
    >
      <div className={styles.fontPair}>
        <Select
          label="Completion sound"
          value={props.value}
          options={soundOptions}
          onChange={(value) => void props.onChange(value).then(setError)}
        />
        <IconButton
          label="Preview completion sound"
          disabled={props.value === 'off'}
          onClick={() => {
            void playCompletionSound(props.value, true).then((played) => {
              setError(played ? undefined : 'Couldn’t play the sound.');
            });
          }}
        >
          <Play aria-hidden />
        </IconButton>
      </div>
    </Row>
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
