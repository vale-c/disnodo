import {
  agentProvider,
  defaultLaunch,
  type AgentId,
  type AgentInfo,
  type LaunchChoices,
} from '@shared/agents';
import { Brain, Cpu, Zap } from 'lucide-react';
import type { RefObject } from 'react';
import type { SettingsChange } from '../../../preload/api';
import { Select, type SelectOption } from '../ui/Select';
import styles from './LaunchChoices.module.css';

/** The value that leaves the choice to the agent's own configuration. */
const own = 'default';

export type LaunchChange = NonNullable<SettingsChange['agentLaunch']>;

/** The models and efforts offered for `agent`, as a list can show them. */
export function launchOptions(
  agent: AgentInfo,
  choices: LaunchChoices,
): { models: SelectOption<string>[]; efforts: SelectOption<string>[] } {
  const provider = agentProvider(agent.id);
  const models: SelectOption<string>[] =
    provider.model && agent.models.length > 0
      ? [
          { value: own, label: 'Default model', detail: `${agent.name}'s own`, short: 'Model' },
          ...agent.models.map((model) => ({ value: model.id, label: model.name })),
        ]
      : [];
  const chosen = agent.models.find((model) => model.id === choices.model);
  // A model that lists its levels takes only those; otherwise every level some model takes.
  const known = chosen?.efforts ?? [
    ...new Set(agent.models.flatMap((model) => model.efforts ?? [])),
  ];
  const levels = provider.effort?.levels.filter(
    (level) => known.length === 0 || known.includes(level),
  );
  const efforts: SelectOption<string>[] = levels?.length
    ? [
        { value: own, label: 'Default effort', detail: `${agent.name}'s own`, short: 'Effort' },
        ...levels.map((level) => ({ value: level, label: effortName(level) })),
      ]
    : [];
  return { models, efforts };
}

/** Whether `agent` can run fast on `model`, or on its own default model when none is chosen. */
export function offersFast(agent: AgentInfo, model: string | undefined): boolean {
  if (!agentProvider(agent.id).fast) return false;
  const chosen = agent.models.find((each) => each.id === model);
  if (chosen) return chosen.fast !== false;
  return agent.models.length === 0 || agent.models.some((each) => each.fast !== false);
}

/** What fast mode costs, said wherever it can be turned on. */
export const fastHint = 'Faster replies, billed at a premium.';

const effortNames: Record<string, string> = { xhigh: 'Extra high' };
const effortName = (level: string) =>
  effortNames[level] ?? `${level[0]?.toUpperCase() ?? ''}${level.slice(1)}`;

/**
 * The model, effort and, as a chip, speed an agent starts with. A choice is the agent's from then
 * on, wherever it starts: a task, a new session or a resumed one.
 */
export function LaunchSelects({
  agent,
  choices = defaultLaunch,
  onChange,
  variant,
  returnFocus,
}: {
  readonly agent: AgentInfo;
  readonly choices: LaunchChoices | undefined;
  readonly onChange: (change: LaunchChange) => void;
  readonly variant: 'chip' | 'field';
  readonly returnFocus?: RefObject<HTMLElement | null> | undefined;
}) {
  const { models, efforts } = launchOptions(agent, choices);
  const id: AgentId = agent.id;
  const chip = variant === 'chip';
  return (
    <>
      {models.length > 0 && (
        <Select
          label={`${agent.name} model`}
          variant={variant}
          icon={chip ? <Cpu aria-hidden /> : undefined}
          value={models.find((option) => option.value === choices.model)?.value ?? own}
          options={models}
          returnFocus={returnFocus}
          onChange={(value) => {
            const model = value === own ? null : value;
            const next = agent.models.find((each) => each.id === model);
            // An effort the new model does not take goes back to the model's own.
            const keepsEffort =
              choices.effort === undefined ||
              next?.efforts === undefined ||
              next.efforts.includes(choices.effort);
            // So does fast mode, on a model without it.
            const keepsFast = !choices.fast || offersFast(agent, model ?? undefined);
            onChange({
              id,
              model,
              ...(!keepsEffort && { effort: null }),
              ...(!keepsFast && { fast: false }),
            });
          }}
        />
      )}
      {efforts.length > 0 && (
        <Select
          label={`${agent.name} effort`}
          variant={variant}
          icon={chip ? <Brain aria-hidden /> : undefined}
          value={efforts.find((option) => option.value === choices.effort)?.value ?? own}
          options={efforts}
          returnFocus={returnFocus}
          onChange={(value) => {
            onChange({ id, effort: value === own ? null : value });
          }}
        />
      )}
      {chip && offersFast(agent, choices.model) && (
        <button
          type="button"
          className={styles.fast}
          aria-pressed={choices.fast === true}
          title={`Fast mode. ${fastHint}`}
          onClick={() => {
            onChange({ id, fast: !choices.fast });
            returnFocus?.current?.focus();
          }}
        >
          <Zap aria-hidden />
          Fast
        </button>
      )}
    </>
  );
}
