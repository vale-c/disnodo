import { ArrowUpRight } from 'lucide-react';
import styles from './UsageDialog.module.css';

export function ExternalLink({
  url,
  label,
  children,
}: {
  readonly url: string;
  /** Names a link that shows only its arrow. */
  readonly label?: string;
  readonly children?: string;
}) {
  return (
    <a
      className={styles.link}
      href={url}
      aria-label={label}
      title={label}
      onClick={(event) => {
        event.preventDefault();
        void window.disnodo.openLink(url);
      }}
    >
      {children}
      <ArrowUpRight aria-hidden="true" />
    </a>
  );
}
