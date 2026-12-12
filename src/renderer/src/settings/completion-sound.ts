import { completionSounds, type CompletionSound } from '@shared/settings';
import bonusRoom from './sounds/bonus-room.ogg?no-inline';
import feltBell from './sounds/felt-bell.ogg?no-inline';
import floppyDrive from './sounds/floppy-drive.ogg?no-inline';
import platformSix from './sounds/platform-six.ogg?no-inline';

const sounds = {
  off: { label: 'Off', detail: 'No sound', url: undefined },
  'felt-bell': { label: 'Felt Bell', detail: 'One soft note', url: feltBell },
  'platform-six': { label: 'Platform Six', detail: 'Railway departure chime', url: platformSix },
  'floppy-drive': { label: 'Floppy Drive', detail: 'Disk chatter and a beep', url: floppyDrive },
  'bonus-room': { label: 'Bonus Room', detail: 'An arcade flourish', url: bonusRoom },
} satisfies Record<CompletionSound, { label: string; detail: string; url: string | undefined }>;

export const soundOptions = completionSounds.map((value) => ({ value, ...sounds[value] }));

let playing: HTMLAudioElement | undefined;

export async function playCompletionSound(
  sound: CompletionSound,
  preview = false,
): Promise<boolean> {
  const { url } = sounds[sound];
  if (!url || (!preview && playing && !playing.paused && !playing.ended)) return false;
  playing?.pause();
  const clip = new Audio(url);
  playing = clip;
  try {
    await clip.play();
    return true;
  } catch {
    return false;
  }
}
