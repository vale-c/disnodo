import { expect, it } from 'vitest';
import { parseAgentArgs } from './settings';

it('reads agent arguments as plain words and refuses shell syntax', () => {
  expect(parseAgentArgs('  --model opus "--append-system-prompt=be brief" ')).toEqual({
    args: ['--model', 'opus', '--append-system-prompt=be brief'],
  });
  expect(parseAgentArgs('')).toEqual({ args: [] });
  for (const hostile of ['--x; rm -rf ~', '$(whoami)', '--a && b', '`id`', '--x|cat']) {
    expect(parseAgentArgs(hostile)).toHaveProperty('error');
  }
});
