import { accountStatusText, type AccountsState } from '@shared/accounts';
import { agentName } from '@shared/agents';
import type { PaletteCommand } from '../shell/CommandPalette';

const keywords = 'account switch sign in login provider';

export function accountCommands(
  state: AccountsState | undefined,
  onManage: () => void,
  onSwitched: (notice: { tone: 'done' | 'failure'; text: string }) => void,
): PaletteCommand[] {
  return [
    ...(state?.agents ?? []).flatMap(({ agent, active, accounts }) =>
      accounts
        .filter(({ id }) => id !== active)
        .map(({ id, label, status }) => ({
          id: `account:${agent}:${id}`,
          title: `Use ${label} for ${agentName(agent)}`,
          note: accountStatusText(status),
          keywords,
          run: () => {
            void window.disnodo.accounts.use(agent, id).then((used) => {
              onSwitched(
                used.ok
                  ? { tone: 'done', text: `New ${agentName(agent)} sessions use ${label}.` }
                  : { tone: 'failure', text: used.error },
              );
            });
          },
        })),
    ),
    { id: 'accounts.manage', title: 'Manage accounts', keywords, run: onManage },
  ];
}
