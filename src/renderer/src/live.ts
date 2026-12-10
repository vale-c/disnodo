import { useEffect, useEffectEvent, useState } from 'react';

/** What `read` answers, read again whenever `subscribe` reports a change; undefined until then. */
export function useLive<T>(
  read: () => Promise<T>,
  subscribe: (changed: () => void) => () => void,
): T | undefined {
  const [value, setValue] = useState<T>();
  const readNow = useEffectEvent(read);
  const subscribeOnce = useEffectEvent(subscribe);
  useEffect(() => {
    let current = true;
    const refresh = () => {
      void readNow().then((next) => {
        if (current) setValue(() => next);
      });
    };
    const stop = subscribeOnce(refresh);
    refresh();
    return () => {
      current = false;
      stop();
    };
  }, []);
  return value;
}

/**
 * What `read` answers, again every `ms` while the window is visible. `read` answers
 * `undefined` for no news. The answer belongs to `key`: another key reads at once and, unless
 * `keepPrevious`, shows nothing until it answers. `refresh` reads now, showing `known` until then.
 */
export function usePolled<T>(
  key: string | undefined,
  read: () => Promise<T | undefined>,
  ms: number,
  keepPrevious = false,
): { value: T | undefined; refresh: (known?: T) => void } {
  const [polled, setPolled] = useState<{ key: string; value: T; json: string }>();
  const [round, setRound] = useState(0);
  const poll = useEffectEvent(read);
  useEffect(() => {
    if (key === undefined) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (document.visibilityState === 'visible') {
        const value = await poll();
        if (!current) return;
        if (value !== undefined) {
          const json = JSON.stringify(value);
          // The same answer keeps the same object, so nothing renders again.
          setPolled((before) =>
            before?.key === key && before.json === json ? before : { key, value, json },
          );
        }
      }
      if (current) timer = setTimeout(() => void tick(), ms);
    };
    void tick();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key, ms, round]);
  return {
    value: polled && (keepPrevious || polled.key === key) ? polled.value : undefined,
    refresh: (known) => {
      if (known !== undefined && key !== undefined) {
        setPolled({ key, value: known, json: JSON.stringify(known) });
      }
      setRound((before) => before + 1);
    },
  };
}
