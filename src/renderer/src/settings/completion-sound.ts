import { completionSounds, type CompletionSound } from '@shared/settings';
import type { SelectOption } from '../ui/Select';
import slipKnot from './sounds/slip-knot.ogg?no-inline';
import orrery from './sounds/orrery.ogg?no-inline';
import trackZero from './sounds/track-zero.ogg?no-inline';
import acquisition from './sounds/acquisition.ogg?no-inline';

// Keep the stored IDs so existing sound selections follow their refreshed cues.
const sounds = {
  off: { label: 'Off', detail: 'No sound', url: undefined },
  'felt-bell': { label: 'Orrery', detail: 'A tiny brass planet ticks into place', url: orrery },
  'platform-six': { label: 'Acquisition', detail: 'Two pips from the far side', url: acquisition },
  'floppy-drive': {
    label: 'Track Zero',
    detail: 'Three seeks and the head is home',
    url: trackZero,
  },
  'bonus-room': { label: 'Slip Knot', detail: 'A short tug, then it lets go', url: slipKnot },
  custom: { label: 'Custom', detail: undefined, url: undefined },
} satisfies Record<
  CompletionSound,
  { label: string; detail: string | undefined; url: string | undefined }
>;

export function soundOptions(customName: string | undefined): SelectOption<CompletionSound>[] {
  return completionSounds.flatMap<SelectOption<CompletionSound>>((value) => {
    if (value === 'custom')
      return customName ? [{ value, label: 'Custom', detail: customName }] : [];
    return [{ value, label: sounds[value].label, detail: sounds[value].detail }];
  });
}

let playing: { preview: boolean; stop: (interrupted?: boolean) => void } | undefined;

export function stopSoundPreview(): void {
  if (playing?.preview) playing.stop();
}

/** True when this completion is covered by a cue, including one already playing. */
export async function playCompletionSound(
  sound: CompletionSound,
  onPreviewError?: () => void,
): Promise<boolean> {
  if (sound === 'off') return false;
  const preview = onPreviewError !== undefined;
  if (!preview && playing) return true;
  playing?.stop(true);

  let clip: HTMLAudioElement | undefined;
  let objectUrl: string | undefined;
  let interrupted = false;
  let started = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const playback = {
    preview,
    stop: (replaced = false) => {
      if (playing !== playback) return;
      playing = undefined;
      interrupted = replaced;
      if (clip) {
        clip.pause();
        clip.removeAttribute('src');
        clip.load();
      }
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    },
  };
  // Reserve the player before fetching custom audio so previews and completions share one slot.
  playing = playback;
  try {
    let url = sounds[sound].url;
    if (sound === 'custom') {
      const bytes = await window.disnodo.settings.completionAudio();
      if (playing !== playback) return !preview;
      if (!bytes) {
        playback.stop();
        return false;
      }
      objectUrl = URL.createObjectURL(new Blob([bytes]));
      url = objectUrl;
    }
    clip = new Audio(url);
    const release = () => {
      playback.stop();
    };
    clip.addEventListener('ended', release, { once: true });
    clip.addEventListener(
      'error',
      () => {
        if (playing !== playback) return;
        release();
        if (started) onPreviewError?.();
      },
      { once: true },
    );
    await Promise.race([
      clip.play(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error('Audio playback timed out.'));
        }, 3000);
      }),
    ]);
    started = true;
    return true;
  } catch {
    playback.stop();
    return !preview && interrupted;
  } finally {
    clearTimeout(timer);
  }
}
