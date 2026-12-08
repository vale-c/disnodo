import { describe, expect, it } from 'vitest';
import { titleForTask } from './task-title';

const task = {
  prompt: 'Add a one-line footer to fixtures/preview-app/index.html that says "Made with care".',
  folder: 'add-a-one-line-footer-to',
};

describe('titleForTask', () => {
  it('takes the title the agent chose for the work', () => {
    expect(titleForTask('Add Made with care footer', task)).toBe('Add Made with care footer');
  });

  it('waits while the agent shows its own name, the folder or the prompt cut short', () => {
    expect(titleForTask('Claude Code', task)).toBeUndefined();
    expect(titleForTask('add-a-one-line-footer-to', task)).toBeUndefined();
    expect(titleForTask('add-a-one-line-fo...', task)).toBeUndefined();
    expect(titleForTask('Add a one-line footer to fixtures/preview-app...', task)).toBeUndefined();
    expect(titleForTask('  ', task)).toBeUndefined();
  });
});
