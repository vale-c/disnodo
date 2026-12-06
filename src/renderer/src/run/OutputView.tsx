import { useLayoutEffect, useMemo, useRef } from 'react';
import { plainText } from './plain-text';
import styles from './RunPane.module.css';

/** How close to the end counts as following the output. */
const followSlack = 24;

/** Setup and service output, following new lines unless the user scrolled back. */
export function OutputView({ text }: { readonly text: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const following = useRef(true);
  const plain = useMemo(() => plainText(text), [text]);

  useLayoutEffect(() => {
    const element = ref.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [plain]);

  if (!plain.trim()) return null;
  return (
    <pre
      ref={ref}
      className={styles.output}
      role="log"
      aria-label="Output"
      tabIndex={0}
      onScroll={(event) => {
        const element = event.currentTarget;
        following.current =
          element.scrollHeight - element.scrollTop - element.clientHeight <= followSlack;
      }}
    >
      {plain}
    </pre>
  );
}
