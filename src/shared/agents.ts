/** How an agent's interactive session takes the task it starts with. */
export type InitialPrompt =
  /** As the last word: `claude "…"`. */
  | { readonly kind: 'positional' }
  /** After a flag: `qwen -i "…"`. */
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
  /** Words that let the agent act without asking first, as its own CLI spells them. */
  readonly fullAccess?: readonly string[];
  /** The vendor's own install command, run in a terminal the developer watches. */
  readonly install?: string;
  /**
   * Kept so sessions and settings from before still read, but no longer offered: what it
   * became instead.
   */
  readonly retired?: string;
  /** Words that pick the model, and the models offered when the CLI does not list its own. */
  readonly model?: {
    readonly words: (model: string) => readonly string[];
    readonly choices?: readonly ModelChoice[];
  };
  /** Words that set how hard the model thinks, and the levels its CLI takes. */
  readonly effort?: {
    readonly words: (level: string) => readonly string[];
    readonly levels: readonly string[];
  };
  /** Words that turn on the CLI's faster serving, which its vendor bills at a premium. */
  readonly fast?: readonly string[];
}

export interface ModelChoice {
  /** What the CLI takes, such as `opus` or `gpt-6.2-sol`. */
  readonly id: string;
  readonly name: string;
  /** The effort levels this model takes, where they differ from its provider's. */
  readonly efforts?: readonly string[];
  /** Whether the model has fast mode, where the CLI says model by model. */
  readonly fast?: boolean;
}

/** How an agent starts: its model, effort and speed (its own default when absent), and its access. */
export interface LaunchChoices {
  readonly model?: string;
  readonly effort?: string;
  /** Faster serving, billed at a premium. */
  readonly fast?: boolean;
  /** Full: the agent acts without asking. Ask: it asks as its own settings say. */
  readonly access: 'full' | 'ask';
}

/** Agents start with full access: asking before every edit breaks the flow it is there to keep. */
export const defaultLaunch: LaunchChoices = { access: 'full' };

/** A model or effort is one plain word a CLI takes, never shell syntax. */
export const launchWord = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/;

/** The words `choices` add to `id`'s command, before the developer's own arguments. */
export function launchWords(id: AgentId, choices: LaunchChoices): string[] {
  const provider = agentProvider(id);
  const words: string[] = [];
  if (choices.access === 'full' && provider.fullAccess) words.push(...provider.fullAccess);
  if (choices.model && provider.model && launchWord.test(choices.model))
    words.push(...provider.model.words(choices.model));
  if (choices.effort && provider.effort?.levels.includes(choices.effort))
    words.push(...provider.effort.words(choices.effort));
  if (choices.fast && provider.fast) words.push(...provider.fast);
  return words;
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
 * own sign-in and permission model. Prompt styles, and the access, model and
 * effort words, checked against each CLI's help on 2026-12-08.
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
    fullAccess: ['--dangerously-skip-permissions'],
    model: {
      words: (model) => ['--model', model],
      // Aliases, which Claude Code resolves to the latest model of each family.
      choices: [
        { id: 'fable', name: 'Fable' },
        { id: 'opus', name: 'Opus' },
        { id: 'sonnet', name: 'Sonnet' },
        { id: 'haiku', name: 'Haiku' },
      ],
    },
    effort: {
      words: (level) => ['--effort', level],
      levels: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    // The fastMode setting, as /fast sets it. A model without fast mode runs on Opus instead.
    fast: ['--settings', '{"fastMode":true}'],
    install: 'curl -fsSL https://claude.ai/install.sh | bash',
  },
  {
    id: 'codex',
    name: 'Codex',
    commands: ['codex'],
    prompt: positional,
    integration: 'native',
    // Codex picks its own ids; Disnodo reads each back from its session files.
    resume: { words: (id) => ['resume', id] },
    fullAccess: ['--dangerously-bypass-approvals-and-sandbox'],
    // Codex lists its models, with the efforts each takes, in its own cache.
    model: { words: (model) => ['-m', model] },
    effort: {
      words: (level) => ['-c', `model_reasoning_effort=${level}`],
      levels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    },
    // Its /fast, for the models whose cache entry lists a fast tier.
    fast: ['-c', 'service_tier=fast'],
    install: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
  },
  // Google's terminal agent, which replaced Gemini CLI.
  {
    id: 'antigravity',
    name: 'Antigravity',
    commands: ['agy'],
    prompt: flag('--prompt-interactive'),
    integration: 'basic',
    fullAccess: ['--dangerously-skip-permissions'],
    // Its models depend on the account, so it offers none of its own here.
    model: { words: (model) => ['--model', model] },
    effort: {
      words: (level) => ['--effort', level],
      levels: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    install: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    commands: ['gemini'],
    prompt: flag('-i'),
    integration: 'basic',
    fullAccess: ['--yolo'],
    retired: 'Gemini CLI is now Antigravity, Google’s terminal agent.',
  },
  {
    id: 'grok',
    name: 'Grok Build',
    commands: ['grok'],
    prompt: positional,
    integration: 'basic',
    fullAccess: ['--always-approve'],
  },
  // Not `agent`: Grok installs a command by that name too.
  {
    id: 'cursor',
    name: 'Cursor Agent',
    commands: ['cursor-agent'],
    prompt: positional,
    integration: 'basic',
    fullAccess: ['--force'],
    retired: 'Cursor is now Grok Build, and its terminal agent is part of grok.',
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    commands: ['opencode'],
    prompt: flag('--prompt'),
    integration: 'basic',
    fullAccess: ['--auto'],
    install: 'curl -fsSL https://opencode.ai/install | bash',
  },
  {
    id: 'qwen',
    name: 'Qwen Code',
    commands: ['qwen'],
    prompt: flag('-i'),
    integration: 'basic',
    fullAccess: ['--yolo'],
    install: 'npm install -g @qwen-code/qwen-code',
  },
  {
    id: 'copilot',
    name: 'GitHub Copilot',
    commands: ['copilot'],
    prompt: flag('-i'),
    integration: 'basic',
    fullAccess: ['--allow-all'],
    install: 'curl -fsSL https://gh.io/copilot-install | bash',
  },
  {
    id: 'droid',
    name: 'Droid',
    commands: ['droid'],
    prompt: positional,
    integration: 'basic',
    install: 'curl -fsSL https://app.factory.ai/cli | sh',
  },
  {
    id: 'kiro',
    name: 'Kiro',
    commands: ['kiro-cli'],
    leadingArgs: ['chat'],
    prompt: positional,
    integration: 'basic',
    fullAccess: ['--trust-all-tools'],
    install: 'curl -fsSL https://cli.kiro.dev/install | bash',
  },
  {
    id: 'amp',
    name: 'Amp',
    commands: ['amp'],
    prompt: none,
    integration: 'basic',
    fast: ['--fast'],
    install: 'curl -fsSL https://ampcode.com/install.sh | bash',
  },
  // Nous Research's Hermes Agent. It starts in its own terminal interface and is handed the task
  // once ready.
  {
    id: 'hermes',
    name: 'Hermes',
    commands: ['hermes'],
    leadingArgs: ['--tui'],
    prompt: none,
    integration: 'basic',
    fullAccess: ['--yolo'],
    model: { words: (model) => ['--model', model] },
    effort: {
      words: (level) => ['--reasoning', level],
      levels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    },
    install: 'curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash',
  },
  {
    id: 'aider',
    name: 'Aider',
    commands: ['aider'],
    prompt: none,
    integration: 'basic',
    install: 'curl -LsSf https://aider.chat/install.sh | sh',
  },
  {
    id: 'crush',
    name: 'Crush',
    commands: ['crush'],
    prompt: none,
    integration: 'basic',
    fullAccess: ['--yolo'],
    install: 'npm install -g @charmland/crush',
  },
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
  /** The models offered for it; empty when it picks its own and Disnodo knows no list. */
  readonly models: readonly ModelChoice[];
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
