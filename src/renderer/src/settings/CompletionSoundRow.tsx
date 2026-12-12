import { Play } from 'lucide-react';
import { useRef, useState } from 'react';
import type { SettingsChange } from '@shared/ipc';
import type { NotifySettings } from '@shared/settings';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { Select } from '../ui/Select';
import { playCompletionSound, soundOptions, stopSoundPreview } from './completion-sound';
import { readCompletionSound } from './import-completion-sound';
import { Row } from './controls';
import styles from './SettingsDialog.module.css';

export function CompletionSoundRow({
  settings: { completionSound, customSoundName },
  onChange,
}: {
  settings: NotifySettings;
  onChange: (change: SettingsChange) => Promise<string | undefined>;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const browse = useRef<HTMLButtonElement>(null);
  const previewRequest = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [fileError, setFileError] = useState<string>();

  async function saveSound(file: File | null) {
    setBusy(true);
    setFileError(undefined);
    try {
      const customSound = file && {
        name: file.name.replace(/\s+/g, ' ').trim().slice(0, 255) || 'Custom audio',
        bytes: await readCompletionSound(file),
      };
      const failure = await onChange({ customSound });
      if (failure) {
        setFileError(failure);
      } else {
        previewRequest.current += 1;
        stopSoundPreview();
        setError(undefined);
      }
    } catch (error) {
      setFileError(error instanceof Error ? error.message : 'Couldn’t save the custom sound.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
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
            value={completionSound}
            options={soundOptions(customSoundName)}
            disabled={busy}
            onChange={(value) => {
              previewRequest.current += 1;
              stopSoundPreview();
              void onChange({ notify: { completionSound: value } }).then(setError);
            }}
          />
          <IconButton
            label="Preview completion sound"
            disabled={completionSound === 'off' || busy}
            onClick={() => {
              const request = ++previewRequest.current;
              setError(undefined);
              const reportFailure = () => {
                if (request !== previewRequest.current) return;
                setError(
                  completionSound === 'custom'
                    ? 'Couldn’t play the custom sound. Try replacing the file.'
                    : 'Couldn’t play the sound.',
                );
              };
              void playCompletionSound(completionSound, reportFailure).then((played) => {
                if (!played) reportFailure();
              });
            }}
          >
            <Play aria-hidden />
          </IconButton>
        </div>
      </Row>
      <Row
        label="Custom sound"
        hint={
          <>
            {customSoundName ? (
              <span className={styles.soundFilename} title={customSoundName}>
                {customSoundName}
              </span>
            ) : (
              'Up to 5 seconds and 5 MB.'
            )}
            <span role="status">{fileError}</span>
          </>
        }
      >
        <div className={styles.fontPair}>
          <input
            ref={picker}
            type="file"
            accept="audio/*,.wav,.mp3,.ogg,.opus,.flac,.m4a"
            hidden
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file && !busy) void saveSound(file);
            }}
          />
          <Button
            ref={browse}
            aria-label={customSoundName ? 'Replace custom sound' : 'Import custom sound'}
            aria-disabled={busy}
            onClick={() => {
              if (!busy) picker.current?.click();
            }}
          >
            {customSoundName ? 'Replace…' : 'Import…'}
          </Button>
          {customSoundName && (
            <Button
              variant="quiet"
              aria-label="Remove custom sound"
              disabled={busy}
              onClick={() => {
                browse.current?.focus();
                void saveSound(null);
              }}
            >
              Remove
            </Button>
          )}
        </div>
      </Row>
    </>
  );
}
