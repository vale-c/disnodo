export type InitialPrompt =
  | { readonly kind: 'positional' }
  | { readonly kind: 'flag'; readonly flag: string }
  /** Disnodo pastes it once the program is ready. */
  | { readonly kind: 'none' };

export interface AgentProvider {
  readonly id: string;
  readonly name: string;
  /** The first found on the login shell's PATH runs. */
  readonly commands: readonly [string, ...string[]];
  readonly leadingArgs?: readonly string[];
  readonly prompt: InitialPrompt;
  /** Native agents report their status. */
  readonly integration: 'native' | 'basic';
  readonly resume?: SessionResume;
  readonly fullAccess?: readonly string[];
  readonly install?: string;
  readonly retired?: string;
  /** `choices` are offered when the CLI lists none. */
  readonly model?: {
    readonly words: (model: string) => readonly string[];
    readonly choices?: readonly ModelChoice[];
  };
  readonly effort?: {
    readonly words: (level: string) => readonly string[];
    readonly levels: readonly string[];
  };
  /** Words that turn on the CLI's faster serving, which its vendor bills at a premium. */
  readonly fast?: readonly string[];
}

export interface ModelChoice {
  readonly id: string;
  readonly name: string;
  /** Overrides the provider's levels. */
  readonly efforts?: readonly string[];
  /** Whether the model has fast mode, where the CLI says model by model. */
  readonly fast?: boolean;
}

/** Absent means the CLI's own default. */
export interface LaunchChoices {
  readonly model?: string;
  readonly effort?: string;
  /** Faster serving, billed at a premium. */
  readonly fast?: boolean;
  readonly access: 'full' | 'ask';
}

/** Asking before every edit breaks the developer's flow. */
export const defaultLaunch: LaunchChoices = { access: 'full' };

/** Never shell syntax. */
export const launchWord = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/;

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
  /** Absent: Disnodo reads the agent's own id back once the session begins. */
  readonly assign?: (id: string) => readonly string[];
  /** Exactly that session, never the folder's latest. */
  readonly words: (id: string) => readonly string[];
}

const positional = { kind: 'positional' } as const;
const none = { kind: 'none' } as const;
const flag = (name: string) => ({ kind: 'flag', flag: name }) as const;

/** Flags checked against each CLI's help on 2026-12-08. */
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
      // Aliases Claude Code resolves to each family's latest model.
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
    // Its commands run as its own children, so they end with the session. The shared server
    // another Codex client may have started would keep them running after Disnodo quits.
    leadingArgs: ['--no-daemon'],
    prompt: positional,
    integration: 'native',
    resume: { words: (id) => ['resume', id] },
    fullAccess: ['--dangerously-bypass-approvals-and-sandbox'],
    // Codex lists its own models in its cache.
    model: { words: (model) => ['-m', model] },
    effort: {
      words: (level) => ['-c', `model_reasoning_effort=${level}`],
      levels: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    },
    // Its /fast, for the models whose cache entry lists a fast tier.
    fast: ['-c', 'service_tier=fast'],
    install: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    commands: ['agy'],
    prompt: flag('--prompt-interactive'),
    integration: 'basic',
    fullAccess: ['--dangerously-skip-permissions'],
    // Its models depend on the account.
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
    resume: {
      assign: (id) => ['--session-id', id],
      words: (id) => ['--resume', id],
    },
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
    // Its own server, which ends with the session. The background one it starts by default
    // outlives the session, and Disnodo's quit with it.
    leadingArgs: ['--standalone'],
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
    resume: {
      assign: (id) => ['--session-id', id],
      words: (id) => ['--resume', id],
    },
    fullAccess: ['--yolo'],
    install: 'npm install -g @qwen-code/qwen-code',
  },
  {
    id: 'copilot',
    name: 'GitHub Copilot',
    commands: ['copilot'],
    prompt: flag('-i'),
    integration: 'basic',
    resume: {
      assign: (id) => ['--session-id', id],
      // Its --session-id resumes too, but starts a new session where none matches.
      words: (id) => [`--resume=${id}`],
    },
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

export const agentIds = agentProviders.map((provider) => provider.id) as [AgentId, ...AgentId[]];

export function isAgentId(value: unknown): value is AgentId {
  return agentIds.some((id) => id === value);
}

export function agentProvider(id: AgentId): AgentProvider {
  return agentProviders.find((provider) => provider.id === id) ?? agentProviders[0];
}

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
  /** Empty when Disnodo knows no list. */
  readonly models: readonly ModelChoice[];
}

/** Unknown is never read as working. */
export type ProviderVersion =
  | { readonly kind: 'known'; readonly text: string }
  | { readonly kind: 'unknown'; readonly reason: string };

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
}
