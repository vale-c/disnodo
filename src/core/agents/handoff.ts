import { constants } from 'node:fs';
import { glob, open, realpath, type FileHandle } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { agentName } from '@shared/agents';
import { handoffLimit, type HandoffSource } from '@shared/handoff';
import { codexSessionMeta } from './codex-sessions';

interface Message {
  readonly role: 'Developer' | 'Assistant' | 'Session summary';
  readonly text: string;
}

const headBytes = 512 * 1024;
const tailBytes = 4 * 1024 * 1024;
const gap = '[Some conversation history omitted]';

export async function handoffNote(
  source: HandoffSource,
  env: NodeJS.ProcessEnv,
): Promise<string | null> {
  const { agent, resumeId: id } = source;
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) return null;
  const cwd = await realpath(source.cwd).catch(() => source.cwd);
  const paths = new Set([source.cwd, cwd]);
  const home = env['HOME'] ?? homedir();
  if (agent === 'grok') {
    return grokNote(resolve(cwd, env['GROK_HOME'] ?? resolve(home, '.grok')), id, paths);
  }
  const codex = agent === 'codex';
  // Codex keeps the original cwd in rollout metadata after a resume with --cd.
  const { resumeFrom } = source;
  if (codex && resumeFrom) {
    paths.add(resumeFrom);
    paths.add(await realpath(resumeFrom).catch(() => resumeFrom));
  }
  const root = resolve(
    cwd,
    codex
      ? (env['CODEX_HOME'] ?? resolve(home, '.codex'))
      : (env['CLAUDE_CONFIG_DIR'] ?? resolve(home, '.claude')),
  );
  const patterns = codex
    ? [`sessions/*/*/*/rollout-*-${id}.jsonl`, `archived_sessions/rollout-*-${id}.jsonl`]
    : [...paths].map((path) => {
        const slug = path.replace(/[^a-z0-9]/gi, '-');
        const folder = slug.length > 200 ? `${slug.slice(0, 200)}-*` : slug;
        return `projects/${folder}/${id}.jsonl`;
      });

  for await (const path of glob(patterns, { cwd: root })) {
    const history = await readHistory(resolve(root, path));
    if (!history) continue;
    if (codex) {
      const meta = codexSessionMeta(history.head[0]);
      if (meta?.id !== id || !paths.has(meta.cwd)) continue;
    }
    const messages = (lines: string[]) =>
      lines.flatMap((line) => {
        const record = parseRecord(line);
        const message = codex ? codexMessage(record) : claudeMessage(record, id, paths);
        return message?.text ? [message] : [];
      });
    const first = messages(history.head);
    const recent = messages(history.tail);
    if (first.length || recent.length) return note(agentName(agent), first, recent, history.cut);
  }
  return null;
}

async function grokNote(root: string, id: string, paths: ReadonlySet<string>) {
  let sessionDir: string | undefined;
  for await (const entry of glob(`sessions/*/${id}`, { cwd: root, withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = resolve(entry.parentPath, entry.name);
    const info = object((await readSummary(resolve(dir, 'summary.json')))?.['info']);
    if (info?.['id'] !== id || typeof info['cwd'] !== 'string' || !paths.has(info['cwd'])) continue;
    if (sessionDir !== undefined) return null;
    sessionDir = dir;
  }
  if (sessionDir === undefined) return null;

  const history = await readHistory(resolve(sessionDir, 'updates.jsonl'));
  if (!history) return null;
  // An unread rewind can invalidate the opening messages of a large transcript.
  const { messages, omitted } = grokMessages(
    history.cut ? history.tail : history.head,
    id,
    history.cut,
  );
  if (messages.length === 0) return null;
  const agent = agentName('grok');
  return omitted ? note(agent, [], messages, true) : note(agent, messages, [], false);
}

function openLocalFile(path: string) {
  return open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW).catch(
    () => undefined,
  );
}

async function readSummary(path: string) {
  const file = await openLocalFile(path);
  if (!file) return undefined;
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > headBytes) return undefined;
    const length = stat.size + 1;
    const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, 0);
    if (bytesRead !== stat.size) return undefined;
    return parseRecord(buffer.subarray(0, bytesRead).toString('utf8'));
  } finally {
    await file.close();
  }
}

async function readHistory(path: string) {
  const file = await openLocalFile(path);
  if (!file) return undefined;
  try {
    const stat = await file.stat();
    if (!stat.isFile()) return undefined;
    if (stat.size <= headBytes + tailBytes) {
      return { head: await linesAt(file, 0, stat.size), tail: [], cut: false };
    }
    return {
      head: await linesAt(file, 0, headBytes),
      tail: await linesAt(file, stat.size - tailBytes, tailBytes),
      cut: true,
    };
  } finally {
    await file.close();
  }
}

async function linesAt(file: FileHandle, start: number, length: number): Promise<string[]> {
  const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, start);
  const lines = buffer.subarray(0, bytesRead).toString('utf8').split('\n');
  // A file may still be written. Use only complete lines within the selected ranges.
  return lines.slice(start === 0 ? 0 : 1, -1);
}

function parseRecord(line: string): Record<string, unknown> | undefined {
  try {
    return object(JSON.parse(line));
  } catch {
    return undefined;
  }
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function textParts(value: unknown, type: string): string {
  if (!Array.isArray(value)) return '';
  return value
    .map(object)
    .flatMap((part) =>
      part?.['type'] === type && typeof part['text'] === 'string' ? part['text'] : [],
    )
    .join('\n');
}

function claudeMessage(
  record: Record<string, unknown> | undefined,
  id: string,
  paths: ReadonlySet<string>,
): Message | undefined {
  if (record?.['sessionId'] !== id || record['isSidechain'] === true) return undefined;
  if (typeof record['cwd'] !== 'string' || !paths.has(record['cwd'])) return undefined;
  const type = record['type'];
  if (type !== 'user' && type !== 'assistant') return undefined;
  if (record['isMeta'] === true && record['isCompactSummary'] !== true) return undefined;
  const content = object(record['message'])?.['content'];
  const text = typeof content === 'string' ? content : textParts(content, 'text');
  const plain = text
    .replace(
      /<(system-reminder|local-command-stdout|local-command-stderr|command-name|command-message|command-args)>[\s\S]*?<\/\1>/g,
      '',
    )
    .trim();
  const role =
    type === 'assistant'
      ? 'Assistant'
      : record['isCompactSummary'] === true
        ? 'Session summary'
        : 'Developer';
  return { role, text: plain };
}

function codexMessage(record: Record<string, unknown> | undefined): Message | undefined {
  const payload = object(record?.['payload']);
  if (record?.['type'] === 'event_msg' && payload?.['type'] === 'user_message') {
    const message = payload['message'];
    if (typeof message === 'string') return { role: 'Developer', text: message.trim() };
  }
  if (
    record?.['type'] === 'response_item' &&
    payload?.['type'] === 'message' &&
    payload['role'] === 'assistant'
  ) {
    return { role: 'Assistant', text: textParts(payload['content'], 'output_text').trim() };
  }
  return undefined;
}

function grokMessages(lines: string[], id: string, cut: boolean) {
  const messages: Message[] = [];
  const promptStarts: number[] = [];
  let omitted = cut;
  let previousPrompt: number | null | undefined;
  let hasPromptIndex = false;
  let pending: Message | undefined;
  const finishMessage = () => {
    if (!pending) return;
    const text = pending.text.trim();
    if (text) messages.push({ role: pending.role, text });
    pending = undefined;
  };
  for (const line of lines) {
    const record = parseRecord(line);
    if (!record) {
      if (line.trim()) omitted = true;
      continue;
    }
    const method = record['method'];
    const acp = method === undefined || method === 'session/update';
    if (!acp && method !== '_x.ai/session/update') continue;
    const params = method === undefined ? record : object(record['params']);
    if (params?.['sessionId'] !== id) continue;
    const update = object(params['update']);
    const kind = update?.['sessionUpdate'];
    const meta = object(update?.['_meta']);
    const lastPrompt = previousPrompt;
    previousPrompt = undefined;
    if (kind === 'rewind_marker' && method === '_x.ai/session/update') {
      const target = update?.['target_prompt_index'];
      const start = !omitted && typeof target === 'number' ? promptStarts[target] : undefined;
      omitted ||= start === undefined;
      messages.length = start ?? 0;
      promptStarts.length = start !== undefined && typeof target === 'number' ? target : 0;
      pending = undefined;
      continue;
    }
    if (kind === 'turn_completed' || kind === 'tool_call' || meta?.['hostTurn'] === true) {
      finishMessage();
      continue;
    }
    const user = acp && kind === 'user_message_chunk';
    const interjection = user && meta?.['interjection'] === true;
    if (user) {
      const index = meta?.['promptIndex'];
      previousPrompt = typeof index === 'number' ? index : null;
      hasPromptIndex ||= previousPrompt !== null;
      if (previousPrompt !== lastPrompt || interjection) {
        finishMessage();
        if (previousPrompt !== null || !hasPromptIndex) promptStarts.push(messages.length);
      }
      if (
        meta?.['hideFromScrollback'] === true ||
        object(params['_meta'])?.['hideFromScrollback'] === true
      )
        continue;
    }
    const role = user ? 'Developer' : kind === 'agent_message_chunk' ? 'Assistant' : undefined;
    const content = object(update?.['content']);
    const text = interjection ? object(content?.['_meta'])?.['displayText'] : content?.['text'];
    if (!role || content?.['type'] !== 'text' || typeof text !== 'string') continue;
    if (pending?.role !== role) finishMessage();
    pending = { role, text: (pending?.text ?? '') + text };
    if (interjection) finishMessage();
  }
  finishMessage();
  return { messages, omitted };
}

function note(agent: string, head: Message[], tail: Message[], cut: boolean): string {
  const intro =
    `Continue the task in this worktree using the conversation from ${agent} below as context. ` +
    'Check the current files and Git status, then pick up from the latest developer request and any agreed next step.';
  const render = ({ role, text }: Message) => `${role}:\n${text.replaceAll('\0', '')}`;
  const original = head.find((message) => message.role === 'Developer');
  const history = cut ? tail : head;
  const formatted = history.map(render).join('\n\n');
  if (!cut && intro.length + formatted.length + 2 <= handoffLimit) {
    return `${intro}\n\n${formatted}`;
  }

  const opening = original ? render(original) : '';
  const first = opening.length > 4_000 ? opening.slice(0, 4_000) + '\n[…]' : opening;
  const rest = history.filter((message) => message !== original);
  const prefix = [intro, first, gap].filter(Boolean).join('\n\n');
  let room = handoffLimit - prefix.length - 2;
  const recent: string[] = [];
  for (const message of rest.reverse()) {
    const text = render(message);
    const excerpt =
      text.length > 4_000 ? text.slice(0, 2_000) + '\n[…]\n' + text.slice(-1_995) : text;
    if (excerpt.length > room) break;
    recent.unshift(excerpt);
    room -= excerpt.length + 2;
  }
  return [prefix, ...recent].join('\n\n');
}
