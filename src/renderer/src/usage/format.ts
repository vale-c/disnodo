export const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
export const compactNumber = new Intl.NumberFormat(undefined, {
  notation: 'compact',
  maximumFractionDigits: 1,
});
export const currency = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' });
export const fullDate = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});
export const timeOfDay = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
export const shortDate = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

export function percentLeft(remaining: number): string {
  if (remaining > 0 && remaining < 0.1) return '<0.1%';
  if (remaining < 100 && remaining > 99.9) return '>99.9%';
  return `${number.format(remaining)}%`;
}

export function relativeReset(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    return hours % 24 === 0 ? `${days}d` : `${days}d ${hours % 24}h`;
  }
  return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
}
