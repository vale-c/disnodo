import { customSoundMaxBytes, customSoundMaxSeconds } from '@shared/settings';

export async function readCompletionSound(file: File): Promise<ArrayBuffer> {
  if (file.size > customSoundMaxBytes) throw new Error('Choose an audio file of 5 MB or less.');
  const bytes = await file.arrayBuffer().catch(() => {
    throw new Error('Couldn’t open the selected file. Choose an available copy.');
  });
  const invalid = 'Couldn’t read this audio file. Try a WAV, MP3, Ogg or FLAC.';
  const url = URL.createObjectURL(new Blob([bytes]));
  const audio = new Audio();
  try {
    // Check duration before decoding the whole clip. The decoder catches broken audio frames
    // even when the browser could read the container's metadata.
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(invalid));
      }, 3000);
      audio.onloadedmetadata = () => {
        clearTimeout(timer);
        resolve();
      };
      audio.onerror = () => {
        clearTimeout(timer);
        reject(new Error(invalid));
      };
      audio.preload = 'metadata';
      audio.src = url;
    });
    checkDuration(audio.duration);
  } finally {
    audio.removeAttribute('src');
    audio.load();
    URL.revokeObjectURL(url);
  }
  const context = new OfflineAudioContext(1, 1, 24_000);
  const decoded = await context.decodeAudioData(bytes.slice(0)).catch(() => {
    throw new Error(invalid);
  });
  checkDuration(decoded.duration);
  return bytes;
}

function checkDuration(duration: number): void {
  if (duration > customSoundMaxSeconds || !Number.isFinite(duration)) {
    throw new Error('Choose a clip that lasts 5 seconds or less.');
  }
  if (duration <= 0) throw new Error('This file has no playable audio.');
}
