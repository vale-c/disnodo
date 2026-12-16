/** The new-task page's threads. Each list starts with its default. */
export const artworkChoices = {
  form: ['braid', 'silk', 'fan', 'drift', 'off'],
  colour: ['tasks', 'quiet', 'vivid'],
  texture: ['dots', 'fine', 'bold', 'smooth'],
  depth: ['deep', 'subtle', 'off'],
} as const;

export type Artwork = {
  readonly [Key in keyof typeof artworkChoices]: (typeof artworkChoices)[Key][number];
};

/** Takes each valid choice and the default for the rest. */
export function parseArtwork(value: unknown): Artwork {
  const stored = (typeof value === 'object' && value !== null ? value : {}) as Record<
    string,
    unknown
  >;
  return Object.fromEntries(
    Object.entries(artworkChoices).map(([key, options]) => [
      key,
      options.find((option) => option === stored[key]) ?? options[0],
    ]),
  ) as Artwork;
}

export const defaultArtwork = parseArtwork(undefined);
