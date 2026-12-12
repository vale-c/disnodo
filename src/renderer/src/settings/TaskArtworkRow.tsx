import { useRef } from 'react';
import { taskArtworks, type TaskArtwork } from '@shared/task-artwork';
import { Ambient } from '../workspace/Ambient';
import { Select } from '../ui/Select';
import { Row } from './controls';
import styles from './TaskArtworkRow.module.css';

const names: Record<TaskArtwork, string> = {
  off: 'Off',
  unravel: 'Unravel',
  orrery: 'Orrery',
  relief: 'Relief',
};
const options = taskArtworks.map((value) => ({ value, label: names[value] }));

export function TaskArtworkRow({
  value,
  onChange,
}: {
  value: TaskArtwork;
  onChange: (value: TaskArtwork) => void;
}) {
  const composer = useRef<HTMLDivElement>(null);

  return (
    <>
      <Row label="New task artwork">
        <Select label="New task artwork" value={value} options={options} onChange={onChange} />
      </Row>
      <div className={styles.preview} aria-hidden data-artwork-preview>
        {value !== 'off' && <Ambient scene={value} around={composer} preview />}
        <div className={styles.composer} ref={composer}>
          <div className={styles.heading} />
          <div className={styles.input}>
            <span />
            <span />
          </div>
        </div>
      </div>
    </>
  );
}
