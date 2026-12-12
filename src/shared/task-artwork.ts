export const taskArtworks = ['off', 'unravel', 'orrery', 'relief'] as const;
export type TaskArtwork = (typeof taskArtworks)[number];
