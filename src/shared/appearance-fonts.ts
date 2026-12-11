/** `name` is stored; `family` is the face it loads as. */
export const uiFonts = [
  { name: 'Inter Variable', label: 'Inter', family: "'Inter Variable'" },
  { name: 'Geist', label: 'Geist', family: "'Geist Variable'" },
  { name: 'IBM Plex Sans', label: 'IBM Plex Sans', family: "'IBM Plex Sans Variable'" },
  { name: 'system-ui', label: 'System', family: 'system-ui' },
] as const;
export const monoFonts = [
  { name: 'JetBrains Mono', label: 'JetBrains Mono', family: "'JetBrains Mono Variable'" },
  { name: 'Geist Mono', label: 'Geist Mono', family: "'Geist Mono Variable'" },
  { name: 'IBM Plex Mono', label: 'IBM Plex Mono', family: "'IBM Plex Mono'" },
  { name: 'Fira Code', label: 'Fira Code', family: "'Fira Code Variable'" },
] as const;

export function isFontName(name: unknown): name is string {
  return typeof name === 'string' && name.trim() !== '' && /^\P{C}{1,80}$/u.test(name);
}

export function fontFamilyFor(name: string): string {
  const known = [...uiFonts, ...monoFonts].find((font) => font.name === name);
  return known?.family ?? `'${name.replace(/['\\]/g, '\\$&')}'`;
}
