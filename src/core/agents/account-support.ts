import { z } from 'zod';
import type { AgentId } from '@shared/agents';

export interface AccountHome {
  /** Points the CLI at another home. */
  readonly variable: string;
  readonly folder: string;
  /** Credentials, or routes for them, that would win over the account's own sign-in. */
  readonly overrides: readonly string[];
  /** Links to the default home, so accounts differ only in their sign-in. Never a file the CLI keeps credentials in. */
  readonly shared: { readonly folders: readonly string[]; readonly files: readonly string[] };
  /** Names the setting in a shared file that would win over the account's own sign-in. */
  readonly conflict: { readonly file: string; readonly find: (text: string) => string | undefined };
  /** Conversations, created in the default home if absent: they outlive the account. */
  readonly transcripts: readonly string[];
  /** Written once into a new home. */
  readonly seed?: { readonly file: string; readonly text: string };
}

export interface AccountSupport {
  readonly signIn: readonly string[];
  readonly signOut: readonly string[];
  /** Absent when the CLI keeps one sign-in for the whole computer. */
  readonly home?: AccountHome;
}

const claudeOverrides = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_REFRESH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_USE_ANTHROPIC_AWS',
  'CLAUDE_CODE_USE_GATEWAY',
];

const claudeSettings = z.object({
  apiKeyHelper: z.unknown().optional(),
  env: z.record(z.string(), z.unknown()).optional().catch(undefined),
});

function claudeConflict(text: string): string | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  const { data } = claudeSettings.safeParse(value);
  if (data?.apiKeyHelper) return 'apiKeyHelper';
  return claudeOverrides.find((name) => data?.env?.[name]);
}

/** Only above the first table, where it chooses for every session. */
const codexConflict = (text: string) =>
  /^\s*model_provider\s*=\s*["'](?!openai["'])/m.test(text.split(/^\s*\[/m)[0] ?? '')
    ? 'model_provider'
    : undefined;

const grokConflict = (text: string) =>
  /^\s*(?:auth\.)?auth_provider_command\s*=/m.test(text) ? 'auth_provider_command' : undefined;

/** Checked on 2026-12-16 against Claude Code 2.1.345, Codex 0.177.1, Grok 1.0.106 and Antigravity 1.5.30. */
export const accountSupport: Readonly<Record<AgentId, AccountSupport>> = {
  claude: {
    signIn: ['auth', 'login'],
    signOut: ['auth', 'logout'],
    home: {
      variable: 'CLAUDE_CONFIG_DIR',
      folder: '.claude',
      overrides: claudeOverrides,
      conflict: { file: 'settings.json', find: claudeConflict },
      transcripts: ['projects'],
      shared: {
        folders: [
          'agents',
          'commands',
          'file-history',
          'hooks',
          'output-styles',
          'plans',
          'plugins',
          'skills',
          'themes',
          'todos',
        ],
        files: ['CLAUDE.md', 'history.jsonl', 'keybindings.json', 'settings.json'],
      },
      // Else a signed-in account starts by asking how to sign in.
      seed: { file: '.claude.json', text: '{"hasCompletedOnboarding":true}\n' },
    },
  },
  codex: {
    signIn: ['login'],
    signOut: ['logout'],
    home: {
      variable: 'CODEX_HOME',
      folder: '.codex',
      overrides: ['CODEX_API_KEY', 'CODEX_ACCESS_TOKEN'],
      conflict: { file: 'config.toml', find: codexConflict },
      transcripts: ['sessions', 'archived_sessions'],
      shared: {
        folders: ['plugins', 'prompts', 'rules', 'skills'],
        files: ['AGENTS.md', 'config.toml', 'history.jsonl', 'hooks.json'],
      },
    },
  },
  antigravity: { signIn: ['login'], signOut: ['logout'] },
  grok: {
    signIn: ['login'],
    signOut: ['logout'],
    home: {
      variable: 'GROK_HOME',
      folder: '.grok',
      overrides: [
        'GROK_AUTH',
        'GROK_AUTH_PATH',
        'GROK_AUTH_PROVIDER_ACCESS_TOKEN',
        'GROK_AUTH_PROVIDER_COMMAND',
        'GROK_CODE_XAI_API_KEY',
        'GROK_DEPLOYMENT_KEY',
        'XAI_API_KEY',
      ],
      conflict: { file: 'config.toml', find: grokConflict },
      transcripts: ['sessions'],
      shared: {
        folders: [
          'agents',
          'commands',
          'hooks',
          'installed-plugins',
          'memory',
          'personas',
          'plugins',
          'rules',
          'skills',
          'workflows',
        ],
        files: [
          'AGENTS.md',
          'config.toml',
          'lsp.json',
          'pager.toml',
          'sandbox.toml',
          'settings.json',
          'trusted_folders.toml',
        ],
      },
    },
  },
};
