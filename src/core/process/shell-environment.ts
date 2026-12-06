import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { shellQuote } from './shell';

export interface ShellEnvironmentOptions {
  /** The user's shell, e.g. $SHELL. */
  readonly shell: string;
  /** The environment the shell starts with. */
  readonly base: NodeJS.ProcessEnv;
  /** A Node-compatible executable: Node itself, or Electron run as Node. */
  readonly nodePath: string;
  readonly timeoutMs?: number;
}

/** Characters a shell profile may print before the environment arrives. */
const outputLimit = 1024 * 1024;

/**
 * The environment an interactive login shell sets up. A desktop launch
 * inherits the session's environment, which often lacks what shell profiles
 * add to PATH (version managers, Homebrew), so commands and agents resolve
 * the way they do in the user's own terminal. Resolves to `base` when the
 * shell fails or takes longer than the timeout, and never rejects.
 */
export function loginShellEnvironment(
  options: ShellEnvironmentOptions,
): Promise<NodeJS.ProcessEnv> {
  const { shell, base, nodePath, timeoutMs = 10_000 } = options;
  const marker = randomUUID();
  const script = `process.stdout.write(${JSON.stringify(marker)} + JSON.stringify(process.env) + ${JSON.stringify(marker)})`;
  const command = `${shellQuote(nodePath)} -e ${shellQuote(script)}`;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (env: NodeJS.ProcessEnv, problem?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (problem) console.warn(`[environment] using the inherited environment: ${problem}`);
      resolve(env);
    };
    const child = spawn(shell, ['-i', '-l', '-c', command], {
      env: { ...base, ELECTRON_RUN_AS_NODE: '1' },
      // A session of its own: the shell gets no terminal to take over, and a
      // timeout can end everything its profile started.
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const kill = () => {
      try {
        if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
      } catch {
        // Already gone.
      }
    };
    const timer = setTimeout(() => {
      kill();
      finish(base, `${shell} took longer than ${timeoutMs} ms`);
    }, timeoutMs);
    let stdout = '';
    // Parsed as soon as the closing marker arrives: a job the profile left
    // running may hold the pipe open long after the shell exits.
    const parse = () => {
      const start = stdout.indexOf(marker);
      const end = stdout.indexOf(marker, start + marker.length);
      if (start === -1 || end === -1) return false;
      try {
        const parsed = JSON.parse(stdout.slice(start + marker.length, end)) as Record<
          string,
          unknown
        >;
        const env: NodeJS.ProcessEnv = {};
        for (const [key, value] of Object.entries(parsed)) {
          if (typeof value === 'string' && key !== 'ELECTRON_RUN_AS_NODE') env[key] = value;
        }
        finish(env);
      } catch {
        finish(base, `${shell} printed an unreadable environment`);
      }
      return true;
    };
    const read = (chunk: string) => {
      stdout += chunk;
      if (parse()) {
        child.stdout.off('data', read);
      } else if (stdout.length > outputLimit) {
        child.stdout.off('data', read);
        kill();
        finish(base, `${shell} printed more than ${outputLimit} characters before the environment`);
      }
    };
    child.stdout.setEncoding('utf8').on('data', read);
    child.once('error', (error) => {
      finish(base, `${shell} could not start: ${error.message}`);
    });
    child.once('close', () => {
      if (!parse()) finish(base, `${shell} printed no environment`);
    });
  });
}
