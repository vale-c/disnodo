import { Popover } from '@base-ui/react/popover';
import { CircleAlert } from 'lucide-react';
import { useState } from 'react';
import { formatPreviewErrors, type PreviewError } from '@shared/preview';
import { Button } from '../ui/Button';
import styles from './RunPane.module.css';

interface PageErrorsProps {
  readonly url: string;
  readonly errors: readonly PreviewError[];
  readonly sendLabel: string;
  readonly onSend: (text: string) => Promise<boolean>;
  readonly onOpenChange: (open: boolean) => void;
}

export function PageErrors({ url, errors, sendLabel, onSend, onOpenChange }: PageErrorsProps) {
  const [open, setOpen] = useState(false);
  const change = (next: boolean) => {
    setOpen(next);
    onOpenChange(next);
  };
  const noun = errors.length === 1 ? 'error' : 'errors';
  return (
    <Popover.Root open={open} onOpenChange={change}>
      <Popover.Trigger className={styles.pageErrors} aria-label={`${errors.length} page ${noun}`}>
        <CircleAlert />
        {errors.length}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className={styles.errorsPositioner} align="end" sideOffset={4}>
          <Popover.Popup className={styles.errorsPopup}>
            <Popover.Title className={styles.errorsTitle}>
              {errors.length} {noun} in the page
            </Popover.Title>
            <ol className={styles.errorsList}>
              {errors.map((error, index) => (
                <li key={index} className={styles.errorsItem}>
                  <span className={styles.errorsMessage}>{error.message}</span>
                  {(error.source !== null || error.count > 1) && (
                    <span className={styles.errorsMeta}>
                      {error.source && <span className={styles.errorsSource}>{error.source}</span>}
                      {error.count > 1 && <span>{error.count}×</span>}
                    </span>
                  )}
                </li>
              ))}
            </ol>
            <div className={styles.errorsActions}>
              <Button
                variant="quiet"
                onClick={() => {
                  void window.disnodo.preview.clearErrors();
                  change(false);
                }}
              >
                Clear
              </Button>
              <Button
                variant="primary"
                truncate
                title={sendLabel}
                onClick={() => {
                  void onSend(formatPreviewErrors(url, errors)).then((sent) => {
                    if (!sent) return;
                    void window.disnodo.preview.clearErrors();
                    change(false);
                  });
                }}
              >
                {sendLabel}
              </Button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
