import { Folder } from 'lucide-react';
import type { RefObject } from 'react';
import type { ProjectId, ProjectInfo } from '@shared/workspace';
import { Select, type SelectOption } from '../ui/Select';
import styles from './NewWorkspace.module.css';

export function TaskProjectPicker({
  projects,
  projectId,
  onChange,
  disabled,
  prompt,
}: {
  readonly projects: readonly ProjectInfo[];
  readonly projectId: ProjectId | null;
  readonly onChange: (id: ProjectId | null) => void;
  readonly disabled: boolean;
  readonly prompt: RefObject<HTMLTextAreaElement | null>;
}) {
  if (!projects.length) return <span className={styles.project}>No project</span>;
  const options: SelectOption<ProjectId | 'none'>[] = [
    { value: 'none', label: 'No project' },
    ...projects.map((option) => ({
      value: option.id,
      label: projects.some((other) => other.id !== option.id && other.name === option.name)
        ? option.displayRoot
        : option.name,
      short: option.name,
    })),
  ];
  return (
    <Select
      label="Project"
      variant="chip"
      icon={<Folder aria-hidden />}
      value={projectId ?? 'none'}
      options={options}
      onChange={(id) => {
        onChange(id === 'none' ? null : id);
      }}
      disabled={disabled}
      returnFocus={prompt}
    />
  );
}
