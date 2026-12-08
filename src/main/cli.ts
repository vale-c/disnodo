/**
 * The `disnodo` command, on the PATH of every Disnodo terminal. It lets an agent (or you) hand
 * a task to another agent in a workspace of its own, and follow that work. It runs as plain
 * Node and talks to the running app through the socket its terminal names.
 */
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { agentIds, type AgentId } from '@shared/agents';
import {
  delegationEnv,
  type DelegateStatus,
  type DelegationRequest,
  type DelegationResponse,
} from '@shared/delegation';

const help = `disnodo: hand work to other agents, each in a workspace of its own.

  disnodo new <name> [--agent <id>] [--from <ref>] <task…>
                                              Create a workspace and start an agent on the task.
                                              It branches from the project's main checkout, or
                                              from <ref> as this checkout names it (HEAD for this
                                              branch's commits; uncommitted work stays here).
                                              Use - as the task to read it from standard input.
  disnodo list                                What this terminal delegated, and how each is doing.
  disnodo show <name> [--lines <n>]           One delegate's state and the end of its screen.
  disnodo send <name> <text…>                 Type a follow-up into that agent and press Enter.
                                              Refused once it has ended, or while it waits on
                                              the developer.
  disnodo wait <name> [--timeout <seconds>]   Wait until that agent is done with its task or
                                              the last thing sent: it reported the end of its
                                              turn, it waits on the developer, or it ended.
                                              Exits 124 if the timeout (default 1800) comes
                                              first, 3 for an agent that does not report, and
                                              4 for one that ended with an earlier run of
                                              Disnodo and waits to be resumed there.

  Add --json to any command for machine-readable output.
  States: working, waiting (on the developer, who answers it in Disnodo), ready (a result
  or an error to read), idle, ended, past (it ended with an earlier run of Disnodo; the
  developer can resume it there). Each delegate shows in Disnodo's sidebar like any work.
  After Disnodo restarts, this terminal's delegates are reachable again only from this same
  agent session, once the developer resumes it.
  Agents: ${agentIds.join(', ')}.`;

/** How long wait gives an agent that is not native to report anything. */
const unreportedGraceMs = 20_000;

class Usage extends Error {}
/** The agent cannot say when it is done. */
class Unknowable extends Error {}
/** The agent was not done in time. */
class TimedOut extends Error {}
/** The agent ended with an earlier run and is not working on anything. */
class NotRunning extends Error {}

interface Parsed {
  readonly words: string[];
  readonly options: Map<string, string | true>;
}

function parse(args: readonly string[]): Parsed {
  const words: string[] = [];
  const options = new Map<string, string | true>();
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? '';
    if (arg === '--json') options.set('json', true);
    else if (arg === '--agent' || arg === '--from' || arg === '--lines' || arg === '--timeout') {
      const value = args[++index];
      if (value === undefined) throw new Usage(`${arg} needs a value.`);
      options.set(arg.slice(2), value);
    } else words.push(arg);
  }
  return { words, options };
}

function ask(request: DelegationRequest): Promise<unknown> {
  const socket = process.env[delegationEnv.socket];
  const token = process.env[delegationEnv.token];
  if (!socket || !token) {
    throw new Usage('Run disnodo from a terminal that Disnodo started.');
  }
  return new Promise((resolve, reject) => {
    const connection = connect(socket);
    let answer = '';
    connection.setEncoding('utf8');
    connection.on('connect', () => {
      connection.write(`${JSON.stringify({ token, request })}\n`);
    });
    connection.on('data', (chunk: string) => {
      answer += chunk;
    });
    connection.on('error', () => {
      reject(new Error('Disnodo is not answering. Is the app still running?'));
    });
    connection.on('end', () => {
      try {
        const response = JSON.parse(answer) as DelegationResponse;
        if (response.ok) resolve(response.value);
        else reject(new Error(response.error));
      } catch {
        reject(new Error('Disnodo gave an answer this command cannot read.'));
      }
    });
  });
}

function describe(status: DelegateStatus): string {
  const changes = status.changes
    ? status.changes.files === 0
      ? 'no changes'
      : `${status.changes.files} files, +${status.changes.additions} −${status.changes.deletions}`
    : 'changes unknown';
  const detail = status.detail ? ` — ${status.detail}` : '';
  return `${status.name} [${status.state}]${detail}\n  ${status.agent} on ${status.branch}, ${changes}\n  ${status.path}`;
}

function print(value: unknown, json: boolean, text: () => string): void {
  process.stdout.write(json ? `${JSON.stringify(value, null, 2)}\n` : `${text()}\n`);
}

async function main(args: readonly string[]): Promise<void> {
  const [command, ...rest] = args;
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    process.stdout.write(`${help}\n`);
    return;
  }
  const { words, options } = parse(rest);
  const json = options.has('json');
  const target = () => {
    const name = words[0];
    if (!name) throw new Usage(`disnodo ${command} needs the name of a delegate.`);
    return name;
  };
  switch (command) {
    case 'new': {
      const [name, ...taskWords] = words;
      let task = taskWords.join(' ');
      if (task === '-') task = readFileSync(0, 'utf8');
      if (!name || !task.trim()) throw new Usage('disnodo new needs a name and a task.');
      const agent = options.get('agent');
      if (agent !== undefined && !agentIds.some((id) => id === agent)) {
        throw new Usage(`Unknown agent ${String(agent)}. Agents: ${agentIds.join(', ')}.`);
      }
      const from = options.get('from');
      const status = (await ask({
        op: 'new',
        name,
        task: task.trim(),
        ...(typeof agent === 'string' && { agent: agent as AgentId }),
        ...(typeof from === 'string' && { from }),
      })) as DelegateStatus;
      print(status, json, () => `Started ${describe(status)}`);
      return;
    }
    case 'list': {
      const all = (await ask({ op: 'list' })) as DelegateStatus[];
      print(all, json, () =>
        all.length === 0
          ? 'This terminal has delegated nothing yet.'
          : all.map(describe).join('\n'),
      );
      return;
    }
    case 'show': {
      const lines = Number(options.get('lines') ?? 40);
      const status = (await ask({ op: 'show', target: target(), lines })) as DelegateStatus;
      print(status, json, () => `${describe(status)}\n\n${status.screen ?? ''}`);
      return;
    }
    case 'send': {
      const text = words.slice(1).join(' ');
      if (!text.trim()) throw new Usage('disnodo send needs the text to send.');
      await ask({ op: 'send', target: target(), text });
      print({ sent: true }, json, () => `Sent to ${target()}.`);
      return;
    }
    case 'wait': {
      const seconds = Number(options.get('timeout') ?? 1800);
      if (!(seconds > 0)) throw new Usage('--timeout needs a number of seconds.');
      const started = Date.now();
      const deadline = started + seconds * 1000;
      for (;;) {
        const status = (await ask({ op: 'show', target: target(), lines: 1 })) as DelegateStatus;
        if (status.state === 'past') {
          print(status, json, () => describe(status));
          throw new NotRunning(
            `${status.name} ended with an earlier run of Disnodo, so its work was cut off. The developer can resume it in Disnodo.`,
          );
        }
        if (status.finished) {
          print(status, json, () => describe(status));
          return;
        }
        // An agent that is not native gets a moment to show that it reports.
        if (!status.reports && Date.now() - started > unreportedGraceMs) {
          print(status, json, () => describe(status));
          throw new Unknowable(
            `${status.agent} does not report its activity, so wait cannot tell when it finishes. Follow it with disnodo show.`,
          );
        }
        if (Date.now() >= deadline) {
          print(status, json, () => describe(status));
          throw new TimedOut(`${status.name} was still ${status.state} after ${seconds} s.`);
        }
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      }
    }
    default:
      throw new Usage(`Unknown command ${command}. Run disnodo help.`);
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  process.stderr.write(`disnodo: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode =
    error instanceof Usage
      ? 2
      : error instanceof Unknowable
        ? 3
        : error instanceof TimedOut
          ? 124
          : error instanceof NotRunning
            ? 4
            : 1;
});
