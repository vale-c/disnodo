import { homedir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { childEnvironment } from '../process/environment';
import { OwnedProcess } from '../process/owned-process';
import { shellQuote } from '../process/path';

const timeoutMs = 8_000;
const stdoutLimit = 1024 * 1024;
const stderrLimit = 4096;

export interface UsageProcess {
  readonly path: string;
  readonly env: NodeJS.ProcessEnv;
  readonly signal: AbortSignal;
}

export async function runUsageProcess(
  process: UsageProcess,
  args: readonly string[],
  onOutput: (chunk: string, send: (message: object) => void) => boolean,
  initial?: object,
) {
  process.signal.throwIfAborted();
  const { owned, input, output, errors } = await OwnedProcess.startPiped({
    command: ['exec', ...[process.path, ...args].map(shellQuote)].join(' '),
    cwd: homedir(),
    env: childEnvironment({ ...process.env, NO_COLOR: '1' }),
  });
  const finished = Promise.withResolvers<'complete' | 'overflow'>();
  const clock = new AbortController();
  let received = 0;
  let stderr = '';
  const send = (message: object) => {
    input.write(`${JSON.stringify(message)}\n`);
  };
  input.on('error', () => undefined);
  output.setEncoding('utf8').on('data', (chunk: string) => {
    received += chunk.length;
    if (received > stdoutLimit) finished.resolve('overflow');
    else if (onOutput(chunk, send)) finished.resolve('complete');
  });
  errors.setEncoding('utf8').on('data', (chunk: string) => {
    stderr += chunk.slice(0, Math.max(0, stderrLimit - stderr.length));
  });
  try {
    if (initial) send(initial);
    else input.end();
    const end = await Promise.race([
      finished.promise,
      owned.exited,
      delay(timeoutMs, 'timeout' as const, {
        signal: AbortSignal.any([process.signal, clock.signal]),
      }),
    ]);
    return { end, stderr };
  } finally {
    clock.abort();
    input.end();
    await owned.stop();
  }
}

export function readUsageMessages(
  process: UsageProcess,
  args: readonly string[],
  initial: object,
  onMessage: (message: unknown, send: (message: object) => void) => boolean,
) {
  let buffer = '';
  return runUsageProcess(
    process,
    args,
    (chunk, send) => {
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        let message: unknown;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (onMessage(message, send)) return true;
      }
      return false;
    },
    initial,
  );
}
