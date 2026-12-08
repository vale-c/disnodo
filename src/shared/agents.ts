/** How an agent's interactive session takes the task it starts with. */
export type InitialPrompt =
  /** As the last word: `claude "…"`. */
  | { readonly kind: 'positional' }
  /** After a flag: `gemini -i "…"`. */
  | { readonly kind: 'flag'; readonly flag: string }
  /** Not at all: Disnodo pastes it once the program is ready for input. */
  | { readonly kind: 'none' };

export interface AgentProvider {
  readonly id: string;
  readonly name: string;
  /** Executables tried in order; the first on the login shell's PATH runs. */
  readonly commands: readonly [string, ...string[]];
  /** Words always placed right after the command, before the user's arguments. */
  readonly leadingArgs?: readonly string[];
  readonly prompt: InitialPrompt;
  /** Native agents report their status to Disnodo; basic ones only run in a terminal. */
  readonly integration: 'native' | 'basic';
  /** How the agent's own session is picked up again, after Disnodo quits, where it can be. */
  readonly resume?: SessionResume;
}

export interface SessionResume {
  /**
   * Words that start a session under an id Disnodo chose. Without them the agent picks its own
   * id, which Disnodo reads back once the session has begun.
   */
  readonly assign?: (id: string) => readonly string[];
  /** Words that resume exactly the session with that id, never a folder's latest. */
  readonly words: (id: string) => readonly string[];
}

const positional = { kind: 'positional' } as const;
const none = { kind: 'none' } as const;
const flag = (name: string) => ({ kind: 'flag', flag: name }) as const;

/**
 * Agent CLIs Disnodo can start, in the order they are offered. Each brings its
 * own sign-in and permission model. Prompt styles checked against each CLI's
 * help on 2026-12-08.
 */
export const agentProviders = [
  {
    id: 'claude',
    name: 'Claude Code',
    commands: ['claude'],
    prompt: positional,
    integration: 'native',
    resume: {
      assign: (id) => ['--session-id', id],
      words: (id) => ['--resume', id],
    },
  },
  {
    id: 'codex',
    name: 'Codex',
    commands: ['codex'],
    prompt: positional,
    integration: 'native',
    // Codex picks its own ids; Disnodo reads each back from its session files.
    resume: { words: (id) => ['resume', id] },
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    commands: ['gemini'],
    prompt: flag('-i'),
    integration: 'basic',
  },
  { id: 'grok', name: 'Grok Build', commands: ['grok'], prompt: positional, integration: 'basic' },
  // Not `agent`: Grok installs a command by that name too.
  {
    id: 'cursor',
    name: 'Cursor Agent',
    commands: ['cursor-agent'],
    prompt: positional,
    integration: 'basic',
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    commands: ['opencode'],
    prompt: flag('--prompt'),
    integration: 'basic',
  },
  { id: 'qwen', name: 'Qwen Code', commands: ['qwen'], prompt: flag('-i'), integration: 'basic' },
  {
    id: 'copilot',
    name: 'GitHub Copilot',
    commands: ['copilot'],
    prompt: flag('-i'),
    integration: 'basic',
  },
  { id: 'droid', name: 'Droid', commands: ['droid'], prompt: positional, integration: 'basic' },
  {
    id: 'kiro',
    name: 'Kiro',
    commands: ['kiro-cli'],
    leadingArgs: ['chat'],
    prompt: positional,
    integration: 'basic',
  },
  { id: 'amp', name: 'Amp', commands: ['amp'], prompt: none, integration: 'basic' },
  { id: 'aider', name: 'Aider', commands: ['aider'], prompt: none, integration: 'basic' },
  { id: 'crush', name: 'Crush', commands: ['crush'], prompt: none, integration: 'basic' },
] as const satisfies readonly AgentProvider[];

export type AgentId = (typeof agentProviders)[number]['id'];

/** Every agent id, in the table's order; a tuple, as `z.enum` takes. */
export const agentIds = agentProviders.map((provider) => provider.id) as [AgentId, ...AgentId[]];

export function isAgentId(value: unknown): value is AgentId {
  return agentIds.some((id) => id === value);
}

export function agentProvider(id: AgentId): AgentProvider {
  // Every AgentId comes from the table, so the fallback is never taken.
  return agentProviders.find((provider) => provider.id === id) ?? agentProviders[0];
}

/** Whether a past session can be resumed: its provider resumes, and its own id is known. */
export function canResume<
  T extends { readonly agent?: AgentId | undefined; readonly resumeId?: string | undefined },
>(session: T): session is T & { readonly agent: AgentId; readonly resumeId: string } {
  return (
    session.agent !== undefined &&
    agentProvider(session.agent).resume !== undefined &&
    session.resumeId !== undefined
  );
}

export function agentName(id: AgentId): string {
  return agentProvider(id).name;
}

export interface AgentInfo {
  readonly id: AgentId;
  readonly name: string;
}

/** What a `--version` call told about an installed agent. Unknown is never read as working. */
export type ProviderVersion =
  | { readonly kind: 'known'; readonly text: string }
  | { readonly kind: 'unknown'; readonly reason: string };

/** Whether an agent's command is on the login shell's PATH, as Disnodo launches it. */
export type ProviderInstall =
  | {
      readonly kind: 'found';
      readonly command: string;
      readonly path: string;
      readonly version: ProviderVersion;
    }
  | {
      readonly kind: 'missing';
      readonly command: string;
      /** Why it was not found, and what makes it found. */
      readonly reason: string;
      readonly fix: string;
    };

export interface ProviderDiagnosis {
  readonly id: AgentId;
  readonly name: string;
  readonly install: ProviderInstall;
}

export interface ProviderReport {
  readonly providers: readonly ProviderDiagnosis[];
  /** Whether `disnodo` delegation runs on this platform at all. */
  readonly delegation: boolean;
}
