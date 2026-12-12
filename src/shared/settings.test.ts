import { expect, it } from 'vitest';
import { parseAgentArgs, parseNotify } from './settings';

it('keeps existing notification choices and accepts only known completion sounds', () => {
  expect(parseNotify({ waits: false, finishes: true })).toEqual({
    waits: false,
    finishes: true,
    completionSound: 'off',
  });
  expect(parseNotify({ completionSound: 'floppy-drive' }).completionSound).toBe('floppy-drive');
  expect(parseNotify({ completionSound: '/some/file.ogg' }).completionSound).toBe('off');
  expect(parseNotify({ completionSound: 'custom' }).completionSound).toBe('off');
  expect(parseNotify({ completionSound: 'custom', customSoundName: 'cue.ogg' })).toMatchObject({
    completionSound: 'custom',
    customSoundName: 'cue.ogg',
  });
});

it('reads agent arguments as plain words and refuses shell syntax', () => {
  expect(parseAgentArgs('  --model opus "--append-system-prompt=be brief" ')).toEqual({
    args: ['--model', 'opus', '--append-system-prompt=be brief'],
  });
  expect(parseAgentArgs('')).toEqual({ args: [] });
  for (const hostile of ['--x; rm -rf ~', '$(whoami)', '--a && b', '`id`', '--x|cat']) {
    expect(parseAgentArgs(hostile)).toHaveProperty('error');
  }
});
