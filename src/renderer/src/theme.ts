import { useSyncExternalStore } from 'react';

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

function subscribe(onChange: () => void): () => void {
  darkQuery.addEventListener('change', onChange);
  return () => {
    darkQuery.removeEventListener('change', onChange);
  };
}

/** The active appearance, following the operating system. */
export function useColorScheme(): 'light' | 'dark' {
  return useSyncExternalStore(subscribe, () => (darkQuery.matches ? 'dark' : 'light'));
}

export type Look = 'graphite' | 'timetable';

const lookKey = 'disnodo:look';
const lookListeners = new Set<() => void>();

function show(look: Look): void {
  if (look === 'timetable') document.documentElement.dataset.look = 'timetable';
  else delete document.documentElement.dataset.look;
}

let currentLook: Look = localStorage.getItem(lookKey) === 'timetable' ? 'timetable' : 'graphite';
show(currentLook);

function subscribeToLook(onChange: () => void): () => void {
  lookListeners.add(onChange);
  return () => {
    lookListeners.delete(onChange);
  };
}

/** The look on trial: Graphite unless the user turns Timetable on. */
export function useLook(): Look {
  return useSyncExternalStore(subscribeToLook, () => currentLook);
}

/** The attribute comes first: subscribers read computed styles when they are told. */
export function setLook(look: Look): void {
  currentLook = look;
  show(look);
  localStorage.setItem(lookKey, look);
  for (const notify of lookListeners) notify();
}
