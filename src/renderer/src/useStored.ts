import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';

/** State kept as JSON in Web Storage, written when it changes. */
export function useStored<T>(
  storage: Storage,
  key: string,
  fallback: T,
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = storage.getItem(key);
      return stored === null ? fallback : (JSON.parse(stored) as T);
    } catch {
      return fallback;
    }
  });
  const set = useCallback<Dispatch<SetStateAction<T>>>(
    (next) => {
      setValue((now) => {
        const value = next instanceof Function ? next(now) : next;
        try {
          storage.setItem(key, JSON.stringify(value));
        } catch {
          // Full or disabled storage: the value still holds until the window reloads.
        }
        return value;
      });
    },
    [storage, key],
  );
  return [value, set];
}
